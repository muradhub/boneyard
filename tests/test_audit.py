"""AUDIT: hidden tiles stay out of views, search, read labels and owner labels in every mode.

Complements test_no_leak.py (GUARD, not edited): this file walks all twelve modes one by one,
includes the expert rival, and checks the read-head labels, which only the round end may fill.
"""
import torch

from domino import ppo
from domino.bots import club_bot
from domino.env import DominoEnv
from domino.obs import encode
from domino.search import expert_bot
from domino.tiles import NUM_MODES
from tests.test_no_leak import shuffle_hidden


def rollout(mode, B, steps, seed):
    """Club-play rollout, recorded the way PPO collects it."""
    env = DominoEnv(B, seed=seed, modes=[mode])
    rec = {k: [] for k in ("cur", "n", "unseen", "done", "owner", "reward", "value")}
    for _ in range(steps):
        v = env.view()
        rec["cur"].append(env.cur.clone())
        rec["n"].append(env.n.clone())
        rec["unseen"].append(~(v.hand | v.played_by.any(1)))
        r = env.step(club_bot(v, env.gen))
        rec["done"].append(r.done)
        rec["owner"].append(r.final_owner)
        rec["reward"].append(r.reward)
        rec["value"].append(torch.randn(B))
    return {k: torch.stack(v) for k, v in rec.items()}


def test_every_mode_views_and_expert_ignore_hidden_tiles():
    players = {"expert": expert_bot(worlds=2)}
    for mode in range(NUM_MODES):
        for steps in (0, 5):
            env = DominoEnv(8, seed=10 * mode + steps, modes=[mode])
            for _ in range(steps):
                env.step(club_bot(env.view(), env.gen))
            v1, e1 = env.view(), encode(env.view())
            picks = {k: act(v1, torch.Generator().manual_seed(3)) for k, act in players.items()}
            shuffle_hidden(env, 100 + 10 * mode + steps)
            v2 = env.view()
            for name, a, b in zip(v1._fields, v1, v2):
                assert torch.equal(a, b), f"mode {mode}, step {steps}: View.{name} depends on hidden tiles"
            assert torch.equal(e1, encode(v2))
            for k, act in players.items():
                again = act(v2, torch.Generator().manual_seed(3))
                assert torch.equal(picks[k], again), f"mode {mode}: {k} depends on hidden tiles"


def test_read_labels_come_only_from_round_ends():
    """Owners are read only on a round's last step. Junk written on every other step must not
    move a read label or an advantage, and a label may only exist once its round has ended."""
    buf = rollout(mode=5, B=96, steps=40, seed=4)
    args = (buf["value"], buf["reward"], buf["done"], buf["cur"])
    adv, _, ok, owners = ppo.per_player_gae(*args, buf["owner"], 1.0, 0.7)
    label = ppo.read_targets(owners, buf["cur"], buf["n"], buf["unseen"])
    junk = torch.where(buf["done"][..., None], buf["owner"], torch.randint(-1, 5, buf["owner"].shape))
    adv2, _, ok2, owners2 = ppo.per_player_gae(*args, junk, 1.0, 0.7)
    label2 = ppo.read_targets(owners2, buf["cur"], buf["n"], buf["unseen"])
    assert torch.equal(label, label2), "a read label used a step that was not a round end"
    assert torch.equal(ok, ok2) and torch.allclose(adv, adv2)
    labelled = (label != -100).any(-1)
    assert labelled.any()
    assert (owners[labelled] >= 0).all(), "a label was written for a round still running"


def test_owner_is_shown_only_when_a_round_ends():
    env = DominoEnv(128, seed=8)
    seen_end = False
    for _ in range(80):
        r = env.step(club_bot(env.view(), env.gen))
        assert (r.final_owner[~r.done] == -1).all(), "tile owners shown mid-round"
        assert ((r.final_owner[r.done] >= 0) & (r.final_owner[r.done] <= 4)).all()
        seen_end |= bool(r.done.any())
    assert seen_end
