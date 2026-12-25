import torch

from domino.bots import random_bot
from domino.env import DominoEnv
from domino.ppo import Config, Trainer, choice_advantages, per_player_gae, read_targets
from domino.model import PolicyNet, ValueNet
from domino.obs import encode, unseen_tiles


def rollout(T, B, seed):
    env = DominoEnv(B, seed=seed)
    rows = []
    for _ in range(T):
        v = env.view()
        cur, n = env.cur.clone(), env.n.clone()
        hands = env.hands.clone()
        r = env.step(random_bot(v, env.gen))
        rows.append((r.reward, r.done, cur, r.final_owner, n, unseen_tiles(v), hands))
    return map(torch.stack, zip(*rows))


def test_gae_matches_brute_force():
    T, B, lam = 60, 40, 0.8
    reward, done, cur, owner, n, unseen, _ = rollout(T, B, 1)
    value = torch.randn(T, B)
    adv, ret, ok, _ = per_player_gae(value, reward, done, cur, owner, 1.0, lam)
    for b in range(B):
        for t in range(T):
            p = int(cur[t, b])
            # Collect this player's own decisions until the round ends.
            deltas, acc, last, closed = [], 0.0, t, False
            for u in range(t, T):
                if u > t and int(cur[u, b]) == p:
                    deltas.append(acc + float(value[u, b]) - float(value[last, b]))
                    acc, last = 0.0, u
                acc += float(reward[u, b, p])
                if done[u, b]:
                    deltas.append(acc - float(value[last, b]))
                    closed = True
                    break
            assert bool(ok[t, b]) == (closed or len(deltas) > 0)
            if ok[t, b]:
                want = sum(lam**k * x for k, x in enumerate(deltas))
                assert abs(want - float(adv[t, b])) < 1e-3


def test_read_targets_name_the_final_holder():
    T, B = 60, 40
    reward, done, cur, owner, n, unseen, hands = rollout(T, B, 4)
    owners = per_player_gae(torch.zeros(T, B), reward, done, cur, owner, 1.0, 1.0)[3]
    label = read_targets(owners, cur, n, unseen)
    assert (label[~unseen] == -100).all()
    scored = label >= 0
    assert scored.any()
    # A tile already in a rival's hand must be labelled with that rival.
    for t, b, k in scored.nonzero().tolist()[:4000]:
        held = hands[t, b, :, k].nonzero().flatten().tolist()
        if held:
            assert int(label[t, b, k]) == (held[0] - int(cur[t, b])) % int(n[t, b]) - 1


def test_choice_advantages_ignore_forced_returns():
    legal = torch.tensor([[True, True], [True, False], [True, True]])
    adv = torch.tensor([1., 1000., 3.])
    a, count = choice_advantages(adv, legal)
    assert count == 2
    torch.testing.assert_close(a, torch.tensor([-1., 0., 1.]) / 2**0.5)

    # With one or zero choices the centered signal is zero and division stays safe.
    for row in (0, 2):
        legal[row, 1] = False
        a, count = choice_advantages(adv, legal)
        assert count == 1
        assert torch.equal(a, torch.zeros_like(a))


def test_mirrored_board_gets_mirrored_moves():
    env = DominoEnv(512, "cpu", seed=3)
    policy, value = PolicyNet(64, 1), ValueNet(64, 1)
    torch.nn.init.normal_(policy.pi.weight)
    torch.nn.init.normal_(policy.move.weight)
    seen = 0
    for _ in range(12):
        v = env.view()
        flipped = v._replace(ends=v.ends.flip(-1), end_double=v.end_double.flip(-1))
        x, y = encode(v), encode(flipped)
        a, b = policy(x)[0].view(-1, 28, 2), policy(y)[0].view(-1, 28, 2).flip(-1)
        # With equal ends the engine offers one side only, so there is nothing to mirror.
        two = v.ends[:, 0] != v.ends[:, 1]
        torch.testing.assert_close(a[two], b[two])
        torch.testing.assert_close(value(x), value(y))
        seen += int(two.sum())
        env.step(random_bot(v))
    assert seen > 2000


def test_trainer_round_trip(tmp_path):
    cfg = Config(num_envs=64, horizon=32, total_steps=64 * 32 * 2, hidden=32, blocks=1,
                 minibatch=512, eval_every=1, eval_deals=8, device="cpu", out=str(tmp_path))
    path = Trainer(cfg).train(log=lambda s: None)
    t = Trainer(cfg)
    t.load(path)
    assert t.updates == 2 and t.steps == 64 * 32 * 2


def test_ppo_without_revealed_tiles(tmp_path):
    cfg = Config(num_envs=4, horizon=2, hidden=16, blocks=1, epochs=1,
                 device="cpu", out=str(tmp_path))
    t = Trainer(cfg)
    buf = t.collect()
    # Windows with a follow-up decision but no completed round have PPO targets
    # and no read targets.
    buf["cur"][1] = buf["cur"][0]
    buf["done"].zero_()
    buf["owner"].fill_(-1)
    stats = t.update(buf)
    assert stats["read_loss"] == 0
    assert len(t.opt.state) > 0


def test_ppo_stops_before_stepping_on_excess_kl(tmp_path):
    cfg = Config(num_envs=4, horizon=2, hidden=16, blocks=1, epochs=3,
                 minibatch=2, target_kl=0.03, device="cpu", out=str(tmp_path))
    t = Trainer(cfg)
    buf = t.collect()
    buf["done"].fill_(True)
    # Simulate an already drifted policy where every sampled ratio is exp(1).
    buf["logp"] -= 1
    before = [p.detach().clone() for p in t.policy.parameters()]
    stats = t.update(buf)
    assert stats["kl"] > cfg.target_kl
    assert not t.opt.state
    assert all(torch.equal(old, p) for old, p in zip(before, t.policy.parameters()))


def test_resume_without_a_checkpoint_says_so(tmp_path, monkeypatch, capsys):
    import sys
    from domino.train import main

    monkeypatch.setattr(sys, "argv", ["train", "--resume", "--out", str(tmp_path),
                                      "--total_steps", "1", "--num_envs", "2", "--horizon", "2",
                                      "--hidden", "16", "--eval_deals", "2", "--device", "cpu"])
    main()
    assert "starting from scratch" in capsys.readouterr().out


def test_time_schedule_counts_collection_in_current_update(tmp_path, monkeypatch):
    from types import SimpleNamespace
    from domino import ppo

    cfg = Config(num_envs=4, horizon=2, hidden=16, blocks=1, epochs=1,
                 max_minutes=1, eval_rivals=(), device="cpu", out=str(tmp_path))
    t = Trainer(cfg)
    now = 0.0
    monkeypatch.setattr(ppo, "time", SimpleNamespace(time=lambda: now, perf_counter=lambda: now))
    collect = t.collect
    update = t.update
    observed = []

    def collect_with_time():
        nonlocal now
        now += 30
        return collect()

    def record(buf):
        nonlocal now
        observed.append(t.progress())
        stats = update(buf)
        now += 30
        return stats

    monkeypatch.setattr(t, "collect", collect_with_time)
    monkeypatch.setattr(t, "update", record)
    t.train(log=lambda _: None)
    assert observed == [0.5]


def test_ppo_with_no_usable_decisions(tmp_path):
    import math

    cfg = Config(num_envs=4, horizon=1, hidden=16, blocks=1, device="cpu", out=str(tmp_path))
    t = Trainer(cfg)
    buf = t.collect()
    assert not buf["done"].any()
    stats = t.update(buf)
    assert not t.opt.state
    assert all(math.isfinite(value) for value in stats.values())
