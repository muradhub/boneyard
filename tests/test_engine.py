import torch

from domino.env import DominoEnv
from domino.tiles import NUM_MODES, TILES
from tests.reference import Reference


def test_winner_leads_when_the_table_shrinks():
    env = DominoEnv(1, seed=1, winner_leads=True)
    env.reset(mode=2, starter=torch.tensor([3]))
    env.last_winner.fill_(3)
    env.reset(which=env.idx, mode=0)
    assert 0 <= env.cur.item() < 2
    assert env.view().legal.any()


def test_matches_reference_rules():
    B = NUM_MODES * 60
    env = DominoEnv(B, seed=3)
    modes = torch.arange(B) % NUM_MODES
    env.reset(mode=modes)
    refs = [Reference(int(env.variant[i]), int(env.table[i]), env.deck[i].tolist(), int(env.cur[i]))
            for i in range(B)]
    points = torch.zeros(B, 4, dtype=torch.long)
    live = torch.ones(B, dtype=torch.bool)
    gen = torch.Generator().manual_seed(0)
    while live.any():
        v = env.view()
        for i in live.nonzero().flatten().tolist():
            r = refs[i]
            assert r.cur == int(env.cur[i])
            assert r.ids(r.cur) == set(v.hand[i].nonzero().flatten().tolist())
            assert len(r.yard) == int(v.boneyard[i])
            for s in range(r.n):
                assert len(r.hands[(r.cur + s) % r.n]) == int(v.counts[i, s])
            legal = v.legal[i].view(28, 2)
            assert {t for t in r.ids(r.cur) if r.fits(TILES[t])} == set(
                legal.any(1).nonzero().flatten().tolist())
            # `since == 0` must be a true statement about the seat's current tiles.
            for s in range(1, r.n):
                held = r.hands[(r.cur + s) % r.n]
                for suit in range(7):
                    assert sum(suit in t for t in held) <= int(v.since[i, s, suit])
        act = torch.multinomial(v.legal.float(), 1, generator=gen).squeeze(1)
        for i in live.nonzero().flatten().tolist():
            refs[i].play(TILES[int(act[i]) >> 1], int(act[i]) & 1)
        res = env.step(act)
        points += res.points * live[:, None]
        for i in live.nonzero().flatten().tolist():
            assert refs[i].over == bool(res.done[i])
            if refs[i].over:
                assert points[i, :refs[i].n].tolist() == refs[i].points
                w = refs[i].winner
                assert int(res.winner[i]) == (-1 if w is None else w)
        assert res.reward.sum(-1).abs().max() < 1e-5
        live &= ~res.done
