import torch

from domino.bots import club_bot, greedy_bot, random_bot
from domino.env import DominoEnv
from domino.evaluate import play_matches, play_rounds
from domino.ppo import Config, Trainer, per_player_gae, read_targets
from domino.search import sample_worlds
from domino.obs import unseen_tiles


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


def test_worlds_respect_public_information():
    env = DominoEnv(256, seed=5)
    for _ in range(8):
        env.step(club_bot(env.view(), env.gen))
    v = env.view()
    owner = sample_worlds(v, torch.zeros(256, 28, 4), env.gen)
    unseen = unseen_tiles(v)
    assert ((owner > 0) == unseen).all()
    for s in range(1, 4):
        assert ((owner == s).sum(1) == v.counts[:, s]).all()
    assert ((owner == 4).sum(1) == v.boneyard).all()


def test_better_bots_win_more():
    assert play_rounds(greedy_bot, random_bot, 0, 1024)["utility"] > 0.05
    assert play_rounds(club_bot, greedy_bot, 0, 1024)["utility"] > 0
    r = play_matches(club_bot, club_bot, 3, 400)
    assert abs(r["match_win"] - 0.5) < 0.12


def test_trainer_round_trip(tmp_path):
    cfg = Config(num_envs=64, horizon=32, total_steps=64 * 32 * 2, hidden=32, blocks=1,
                 minibatch=512, eval_every=1, eval_deals=8, device="cpu", out=str(tmp_path))
    path = Trainer(cfg).train(log=lambda s: None)
    t = Trainer(cfg)
    t.load(path)
    assert t.updates == 2 and t.steps == 64 * 32 * 2
