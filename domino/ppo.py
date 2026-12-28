"""Self-play PPO.

One network plays every seat, but each seat is trained as a separate player: advantages
chain only through that player's own decisions, so no gradient ever carries a value that
was computed from somebody else's hand.
"""
from __future__ import annotations

import json
import os
import time
from dataclasses import asdict, dataclass, field

import torch
import torch.nn as nn
import torch.nn.functional as F

from .bots import BOTS, net_policy
from .env import DominoEnv
from .evaluate import summary
from .model import READ_CLASSES, PolicyNet, ValueNet, masked_logits
from .obs import OBS_DIM, OFFSETS, encode, unseen_tiles
from .tiles import MAX_SEATS, NUM_MODES


@dataclass
class Config:
    num_envs: int = 4096
    horizon: int = 64
    total_steps: int = 200_000_000
    hidden: int = 384
    blocks: int = 3
    lr: float = 2e-3
    lr_final: float = 2e-4
    epochs: int = 3
    minibatch: int = 4096
    gamma: float = 1.0
    lam: float = 0.7
    clip: float = 0.2
    ent: float = 0.02
    ent_final: float = 0.003
    vf_coef: float = 0.5
    read_coef: float = 0.1
    opening_weight: float = 1.0
    actor_coef: float = 1.0  # zero for the distillation-only policy ablation
    teacher_coef: float = 0.0
    teacher_dir: str = "web/model"
    max_grad_norm: float = 0.5
    target_kl: float = 0.03
    win_bonus: float = 0.0
    ema: float = 0.995
    mode_weights: list = field(default_factory=lambda: [1.0] * NUM_MODES)
    eval_every: int = 25
    eval_deals: int = 256
    eval_rivals: tuple = ("greedy", "club")
    max_minutes: float = 0.0  # 0 = no limit
    seed: int = 1
    device: str = "cuda" if torch.cuda.is_available() else "cpu"
    out: str = "runs/dev"


def per_player_gae(value, reward, done, cur, final_owner, gamma, lam):
    """Backward pass over [T, B] decisions.

    Returns the advantage, the value target, whether each decision had enough future to be
    used, and who ended up with each tile (relative seat labels, -1 when unknown).
    """
    Tn, B = value.shape
    d, i = value.device, torch.arange(B, device=value.device)
    next_v = torch.zeros(B, MAX_SEATS, device=d)
    next_adv = torch.zeros(B, MAX_SEATS, device=d)
    pending = torch.zeros(B, MAX_SEATS, device=d)
    known = torch.zeros(B, MAX_SEATS, dtype=torch.bool, device=d)
    owner = torch.full((B, final_owner.shape[-1]), -1, dtype=final_owner.dtype, device=d)
    adv = torch.zeros_like(value)
    ok = torch.zeros(Tn, B, dtype=torch.bool, device=d)
    owners = torch.full_like(final_owner, -1)
    for t in range(Tn - 1, -1, -1):
        over = done[t][:, None]
        next_v = next_v.masked_fill(over, 0.0)
        next_adv = next_adv.masked_fill(over, 0.0)
        pending = pending.masked_fill(over, 0.0)
        known = known | over
        owner = torch.where(over, final_owner[t], owner)
        pending = pending + reward[t]
        c = cur[t]
        delta = pending[i, c] + gamma * next_v[i, c] - value[t]
        a = delta + gamma * lam * next_adv[i, c]
        has_future = known[i, c]
        ok[t] = has_future
        adv[t] = torch.where(has_future, a, torch.zeros_like(a))
        owners[t] = owner
        next_v[i, c] = value[t]
        next_adv[i, c] = adv[t]
        pending[i, c] = 0.0
        known[i, c] = True
    return adv, adv + value, ok, owners


def read_targets(owners, cur, n, unseen):
    """Class of every unseen tile (0..2 rival seats, 3 boneyard), -100 where not scored."""
    rel = (owners - cur[..., None]) % n[..., None]
    label = torch.where((owners == MAX_SEATS) | (rel == 0), READ_CLASSES - 1, rel - 1)
    return torch.where(unseen & (owners >= 0), label, -100)


def choice_advantages(adv, legal):
    """Standardize over decisions with a choice and zero forced moves."""
    choice = legal.sum(-1) > 1
    count = choice.sum().clamp(min=1)
    mean = (adv * choice).sum() / count
    centered = (adv - mean) * choice
    std = (centered.square().sum() / (count - 1).clamp(min=1)).sqrt()
    return centered / (std + 1e-8), count


def phase_weights(obs, choice, opening):
    """Ramp to full weight after two rotations. Preserve total choice weight."""
    played = obs[:, OFFSETS["played_by"]:OFFSETS["unseen"]].sum(-1)
    seats = (obs[:, OFFSETS["counts"]:OFFSETS["counts"] + 4] > 0).sum(-1)
    phase = (played / (2 * seats.clamp_min(1))).clamp(max=1)
    w = (opening + (1 - opening) * phase) * choice
    return w * (choice.sum() / w.sum().clamp_min(1e-6))


class Trainer:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        torch.manual_seed(cfg.seed)
        if cfg.device.startswith("cuda"):
            torch.backends.cuda.matmul.allow_tf32 = True
        self.env = DominoEnv(cfg.num_envs, cfg.device, seed=cfg.seed,
                             mode_weights=cfg.mode_weights, win_bonus=cfg.win_bonus)
        net = dict(hidden=cfg.hidden, blocks=cfg.blocks)
        self.net_args = net
        self.policy = PolicyNet(**net).to(cfg.device)
        self.value = ValueNet(**net).to(cfg.device)
        self.avg = PolicyNet(**net).to(cfg.device)
        self.avg.load_state_dict(self.policy.state_dict())
        self.teacher = None
        if not 0 < cfg.opening_weight <= 1:
            raise ValueError("opening_weight must be in (0, 1]")
        if cfg.teacher_coef < 0 or cfg.actor_coef < 0:
            raise ValueError("Policy loss coefficients must be nonnegative")
        if cfg.teacher_coef:
            from .export import load_export
            with torch.random.fork_rng(devices=[]):
                self.teacher = load_export(cfg.teacher_dir).to(cfg.device)
        self.opt = torch.optim.Adam(
            [*self.policy.parameters(), *self.value.parameters()], lr=cfg.lr, eps=1e-5
        )
        # Half precision in the update (about 40% more decisions/s on a T4). The low initial
        # scale avoids skipped steps while the value loss is still large.
        self.scaler = torch.amp.GradScaler("cuda", init_scale=1024, enabled=cfg.device.startswith("cuda"))
        self.steps = self.updates = 0
        self.elapsed = 0.0
        self.history = []
        os.makedirs(cfg.out, exist_ok=True)

    # ---------------------------------------------------------------- rollout
    @torch.no_grad()
    def collect(self):
        c, env, d = self.cfg, self.env, self.cfg.device
        T, B = c.horizon, c.num_envs
        buf = dict(
            obs=torch.empty(T, B, OBS_DIM, device=d),
            legal=torch.empty(T, B, 56, dtype=torch.bool, device=d),
            act=torch.empty(T, B, dtype=torch.long, device=d),
            logp=torch.empty(T, B, device=d),
            value=torch.empty(T, B, device=d),
            reward=torch.empty(T, B, MAX_SEATS, device=d),
            done=torch.empty(T, B, dtype=torch.bool, device=d),
            cur=torch.empty(T, B, dtype=torch.long, device=d),
            n=torch.empty(T, B, dtype=torch.long, device=d),
            owner=torch.empty(T, B, 28, dtype=torch.long, device=d),
            unseen=torch.empty(T, B, 28, dtype=torch.bool, device=d),
        )
        for t in range(T):
            view = env.view()
            obs = encode(view)
            logits = masked_logits(self.policy(obs)[0], view.legal)
            if self.teacher is not None:
                if t == 0:
                    buf["teacher"] = logits.new_empty(T, B, 56)
                target = masked_logits(self.teacher(obs)[0], view.legal)
                buf["teacher"][t] = target.softmax(-1)
            logp = F.log_softmax(logits, -1)
            act = torch.multinomial(logp.exp(), 1).squeeze(-1)
            buf["obs"][t], buf["legal"][t], buf["act"][t] = obs, view.legal, act
            buf["logp"][t] = logp.gather(1, act[:, None]).squeeze(1)
            buf["value"][t] = self.value(obs)
            buf["cur"][t], buf["n"][t] = env.cur, env.n
            buf["unseen"][t] = unseen_tiles(view)
            r = env.step(act)
            buf["reward"][t], buf["done"][t], buf["owner"][t] = r.reward, r.done, r.final_owner
        self.steps += T * B
        return buf

    # ---------------------------------------------------------------- learning
    def update(self, buf):
        c = self.cfg
        adv, ret, ok, owners = per_player_gae(
            buf["value"], buf["reward"], buf["done"], buf["cur"], buf["owner"], c.gamma, c.lam
        )
        label = read_targets(owners, buf["cur"], buf["n"], buf["unseen"])
        keep = ok.flatten().nonzero().squeeze(-1)
        flat = {k: buf[k].flatten(0, 1) for k in ("obs", "legal", "act", "logp")}
        adv, ret, label = adv.flatten(), ret.flatten(), label.flatten(0, 1)

        frac = self.progress()
        lr = c.lr + (c.lr_final - c.lr) * frac
        ent_coef = c.ent + (c.ent_final - c.ent) * frac
        for g in self.opt.param_groups:
            g["lr"] = lr

        stats = torch.zeros(4, device=c.device)
        kl_sum, count, stop = 0.0, 0, False
        for _ in range(c.epochs):
            perm = keep[torch.randperm(keep.numel(), device=c.device)]
            for mb in perm.split(c.minibatch):
                if mb.numel() < 2:
                    continue
                obs, legal = flat["obs"][mb], flat["legal"][mb]
                with torch.autocast("cuda", torch.float16, enabled=self.scaler.is_enabled()):
                    logits, read = self.policy(obs)
                    value = self.value(obs)
                logits, read, value = logits.float(), read.float(), value.float()
                logp_all = F.log_softmax(masked_logits(logits, legal), -1)
                logp = logp_all.gather(1, flat["act"][mb][:, None]).squeeze(1)
                log_ratio = logp - flat["logp"][mb]
                ratio = log_ratio.exp()
                with torch.no_grad():
                    kl = ((ratio - 1) - log_ratio).mean().item()
                kl_sum += kl
                if kl > c.target_kl:
                    stop = True
                    break
                a, choices = choice_advantages(adv[mb], legal)
                if c.opening_weight != 1:
                    a = a * phase_weights(obs, legal.sum(-1) > 1, c.opening_weight)
                pi_loss = -torch.min(a * ratio, a * ratio.clamp(1 - c.clip, 1 + c.clip)).sum() / choices
                if c.actor_coef != 1:
                    pi_loss = pi_loss * c.actor_coef
                if self.teacher is not None:
                    teacher = buf["teacher"].flatten(0, 1)[mb]
                    pi_loss -= c.teacher_coef * (1 - frac) * (teacher * logp_all).sum() / choices
                entropy = -(logp_all.exp() * logp_all.masked_fill(~legal, 0)).sum() / choices
                v_loss = F.mse_loss(value, ret[mb])
                targets = label[mb].flatten()
                read_loss = F.cross_entropy(read.flatten(0, 1), targets, reduction="sum")
                read_loss = read_loss / (targets != -100).sum().clamp(min=1)
                loss = pi_loss - ent_coef * entropy + c.vf_coef * v_loss + c.read_coef * read_loss
                self.opt.zero_grad(set_to_none=True)
                self.scaler.scale(loss).backward()
                self.scaler.unscale_(self.opt)
                nn.utils.clip_grad_norm_(self.policy.parameters(), c.max_grad_norm)
                nn.utils.clip_grad_norm_(self.value.parameters(), c.max_grad_norm)
                self.scaler.step(self.opt)
                self.scaler.update()
                with torch.no_grad():
                    stats += torch.stack([pi_loss, v_loss, entropy, read_loss])
                    count += 1
                    for p_avg, p in zip(self.avg.parameters(), self.policy.parameters()):
                        p_avg.lerp_(p, 1 - c.ema)
            if stop:
                break
        self.updates += 1
        ev = 0.0
        if keep.numel() >= 2:
            var = ret[keep].var()
            error = (ret[keep] - buf["value"].flatten()[keep]).var()
            ev = torch.where(var > 0, 1 - error / var, 0.0).item()
        losses = (stats / max(count, 1)).tolist()
        out = dict(zip(("pi_loss", "v_loss", "entropy", "read_loss"), losses))
        out.update(kl=kl_sum / max(count + stop, 1), explained_var=ev, lr=lr)
        return out

    def progress(self):
        done = self.steps / self.cfg.total_steps
        if self.cfg.max_minutes:
            done = max(done, self.elapsed / 60 / self.cfg.max_minutes)
        return min(1.0, done)

    # ---------------------------------------------------------------- running
    def evaluate(self, deals=None):
        """Averaged weights against each rival, mean over all twelve modes."""
        cand = net_policy(self.avg)
        return {
            f"vs_{r}": summary(cand, BOTS[r], deals=deals or self.cfg.eval_deals,
                               device=self.cfg.device, seed=12345)["utility"]
            for r in self.cfg.eval_rivals
        }

    def save(self, name="latest.pt"):
        path = os.path.join(self.cfg.out, name)
        torch.save(dict(
            net=self.net_args, policy=self.avg.state_dict(), raw=self.policy.state_dict(),
            value=self.value.state_dict(), opt=self.opt.state_dict(), scaler=self.scaler.state_dict(), steps=self.steps,
            updates=self.updates, elapsed=self.elapsed, history=self.history,
        ), path + ".tmp")
        os.replace(path + ".tmp", path)
        return path

    def load(self, path):
        ck = torch.load(path, map_location=self.cfg.device, weights_only=True)
        self.policy.load_state_dict(ck["raw"])
        self.avg.load_state_dict(ck["policy"])
        self.value.load_state_dict(ck["value"])
        self.opt.load_state_dict(ck["opt"])
        if ck.get("scaler"):
            self.scaler.load_state_dict(ck["scaler"])
        self.steps, self.updates = ck["steps"], ck["updates"]
        self.elapsed, self.history = ck["elapsed"], ck["history"]

    def train(self, log=print):
        c = self.cfg
        with open(os.path.join(c.out, "config.json"), "w") as f:
            json.dump(asdict(c), f, indent=1)
        while self.progress() < 1.0:
            start = time.perf_counter()
            buf = self.collect()
            collected = time.perf_counter()
            self.elapsed += collected - start
            stats = self.update(buf)
            finished = time.perf_counter()
            self.elapsed += finished - collected
            sps = c.num_envs * c.horizon / (finished - start)
            final = self.progress() >= 1.0
            if self.updates % c.eval_every == 0 or final:
                ev = self.evaluate()
                row = dict(steps=self.steps, minutes=self.elapsed / 60, sps=sps, **stats, **ev)
                self.history.append(row)
                with open(os.path.join(c.out, "history.json"), "w") as f:
                    json.dump(self.history, f)
                self.save()
                log(f"{self.steps/1e6:8.1f}M {self.elapsed/60:6.1f}m {sps/1e3:7.0f}k/s  "
                    + "  ".join(f"{k} {v:+.3f}" for k, v in ev.items())
                    + f"  ent {stats['entropy']:.3f} kl {stats['kl']:.4f} "
                      f"ev {stats['explained_var']:.2f} read {stats['read_loss']:.3f}")
        return self.save("final.pt")
