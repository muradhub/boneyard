"""GUARD: players never see hidden tiles. Do not edit or weaken this file.

Every test reshuffles the tiles the acting player cannot see (rival hands and boneyard,
sizes kept) and requires bit-identical results.
"""
import inspect

import torch

from domino import ppo
from domino.bots import BOTS, club_bot
from domino.env import DominoEnv
from domino.model import PolicyNet, ValueNet
from domino.obs import encode
from domino.search import search_policy


def play_some(B, seed, steps):
    env = DominoEnv(B, seed=seed)
    for _ in range(steps):
        env.step(club_bot(env.view(), env.gen))
    return env


def shuffle_hidden(env, seed):
    """Redeal everything the acting player cannot see, in place."""
    g = torch.Generator().manual_seed(seed)
    changed = 0
    for i in range(env.B):
        me, n, ptr = int(env.cur[i]), int(env.n[i]), int(env.ptr[i])
        seats = [s for s in range(n) if s != me]
        yard = env.deck[i, ptr:].tolist()
        pool = [t for s in seats for t in env.hands[i, s].nonzero().flatten().tolist()] + yard
        before = env.hands[i].clone()
        pool = [pool[j] for j in torch.randperm(len(pool), generator=g).tolist()]
        for s in seats:
            k = int(env.hands[i, s].sum())
            env.hands[i, s] = False
            env.hands[i, s, pool[:k]] = True
            pool = pool[k:]
        if yard:
            env.deck[i, ptr:] = torch.tensor(pool)
        changed += int((before != env.hands[i]).any())
    assert changed > env.B // 2, "the shuffle must actually move tiles"


def test_view_and_networks_ignore_hidden_tiles():
    policy, value = PolicyNet(64, 1), ValueNet(64, 1)
    for steps in (0, 3, 9, 20):
        env = play_some(256, steps, steps)
        v1 = env.view()
        shuffle_hidden(env, 7)
        v2 = env.view()
        for name, a, b in zip(v1._fields, v1, v2):
            assert torch.equal(a, b), f"View.{name} depends on hidden tiles"
        with torch.no_grad():
            assert torch.equal(encode(v1), encode(v2))
            assert torch.equal(policy(encode(v1))[0], policy(encode(v2))[0])
            assert torch.equal(value(encode(v1)), value(encode(v2)))


def test_bots_and_search_ignore_hidden_tiles():
    players = dict(BOTS, search=search_policy(PolicyNet(32, 1), worlds=4))
    for name, act in players.items():
        env = play_some(48, 5, 6)
        a = act(env.view(), torch.Generator().manual_seed(1))
        shuffle_hidden(env, 9)
        b = act(env.view(), torch.Generator().manual_seed(1))
        assert torch.equal(a, b), f"{name} depends on hidden tiles"


def test_training_never_reads_hidden_state():
    """The trainer may use views, public counters and results, never hands or the deck."""
    src = inspect.getsource(ppo)
    for word in (".hands", ".deck", ".ptr", "privileged"):
        assert word not in src, f"ppo.py touches {word}"


def test_advantages_use_only_own_decisions():
    """Changing what other seats' critics said must not move a player's advantage."""
    T, B = 40, 64
    env = DominoEnv(B, seed=2)
    reward, done, cur, owner = [], [], [], []
    for _ in range(T):
        cur.append(env.cur.clone())
        r = env.step(club_bot(env.view(), env.gen))
        reward.append(r.reward), done.append(r.done), owner.append(r.final_owner)
    reward, done, cur, owner = map(torch.stack, (reward, done, cur, owner))
    value = torch.randn(T, B)
    base = ppo.per_player_gae(value, reward, done, cur, owner, 1.0, 0.9)[0]
    for seat in range(4):
        other = torch.where(cur == seat, value, torch.randn(T, B) * 50)
        adv = ppo.per_player_gae(other, reward, done, cur, owner, 1.0, 0.9)[0]
        mine = cur == seat
        assert torch.allclose(adv[mine], base[mine], atol=1e-5)
