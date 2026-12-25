"""Baseline opponents. Each is a function of a `View`, so none of them can peek."""
import torch

from .env import View
from .obs import encode
from .model import masked_logits
from .tiles import FIVES, TEAMS, Tables


def _pick(score, legal, gen=None):
    noise = torch.rand(score.shape, device=score.device, generator=gen) * 1e-3
    return (score + noise).masked_fill(~legal, -1e9).argmax(-1)


def random_bot(v: View, gen=None):
    return _pick(torch.rand(v.legal.shape, device=v.legal.device, generator=gen) * 1e3, v.legal, gen)


def greedy_bot(v: View, gen=None):
    """Always sheds the heaviest tile."""
    T = Tables(v.hand.device)
    return _pick(T.pips.repeat_interleave(2)[None].float().expand(v.legal.shape), v.legal, gen)


def after_play(v: View):
    """Open ends, doubles and Fives points after each of the 56 actions (all public)."""
    T = Tables(v.hand.device)
    B = v.hand.shape[0]
    a, b = T.a.repeat_interleave(2)[None], T.b.repeat_interleave(2)[None]
    side = torch.arange(56, device=v.hand.device)[None] % 2
    here = torch.where(side == 0, v.ends[:, :1], v.ends[:, 1:])
    other = torch.where(side == 0, v.ends[:, 1:], v.ends[:, :1])
    other_d = torch.where(side == 0, v.end_double[:, 1:], v.end_double[:, :1])
    new = torch.where(a == here, b, a)
    dbl = (a == b).expand(B, -1)
    empty = (v.n_played == 0)[:, None]
    new, other = torch.where(empty, b, new), torch.where(empty, a, other)
    total = new * (1 + dbl.long()) + other * (1 + other_d.long())
    total = torch.where(empty, a + b, total)
    pts = torch.where((v.variant[:, None] == FIVES) & (total % 5 == 0), total, 0)
    return new, other, dbl, pts


CLUB_WEIGHTS = dict(pips=0.06, double=0.6, mobility=0.45, block=1.1, points=0.3, partner=0.8)


def club_bot(v: View, gen=None, w=CLUB_WEIGHTS):
    """A solid club player: sheds weight and doubles early, stays flexible, leaves rivals
    ends they have already shown they cannot follow, and takes Fives points."""
    T = Tables(v.hand.device)
    new, other, dbl, pts = after_play(v)
    tile = torch.arange(28, device=v.hand.device).repeat_interleave(2)
    suits = v.hand.float() @ T.has[:7].float().T  # [B, 7]
    used = T.has[:7].float().T[tile]  # [56, 7] suits spent by playing the tile
    left_new = suits.gather(1, new) - used.T[new, torch.arange(56, device=new.device)]
    left_oth = suits.gather(1, other) - used.T[other, torch.arange(56, device=new.device)]
    mobility = left_new.clamp(max=3) + left_oth.clamp(max=3) * (new != other)

    maybe = torch.minimum(v.since, v.counts[..., None]) / v.counts.clamp(min=1)[..., None]
    void = (1 - maybe) * v.present[..., None]  # [B, 4, 7], 1 = certainly cannot follow
    both = void.gather(2, new[:, None].expand(-1, 4, -1)) * void.gather(
        2, other[:, None].expand(-1, 4, -1)
    )
    teams = (v.table == TEAMS)[:, None]
    rivals = both[:, 1] + torch.where(teams, 0.0, 0.5 * both[:, 2]) + 0.5 * both[:, 3]
    partner = torch.where(teams, both[:, 2], 0.0)
    score = (
        w["pips"] * T.pips[tile][None]
        + w["double"] * dbl
        + w["mobility"] * mobility
        + w["block"] * rivals
        - w["partner"] * partner
        + w["points"] * pts
    )
    return _pick(score, v.legal, gen)


def net_policy(net, greedy=True):
    """Wrap a PolicyNet as a bot."""

    @torch.no_grad()
    def act(v: View, gen=None):
        logits = masked_logits(net(encode(v))[0], v.legal)
        if greedy:
            return logits.argmax(-1)
        u = torch.rand(logits.shape, device=logits.device, generator=gen).clamp_min(1e-9)
        return (logits - torch.log(-torch.log(u))).argmax(-1)

    return act


BOTS = {"random": random_bot, "greedy": greedy_bot, "club": club_bot}
