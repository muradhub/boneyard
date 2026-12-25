from domino.bots import club_bot, greedy_bot, random_bot
from domino.env import DominoEnv
from domino.evaluate import play_matches, play_rounds
from domino.obs import unseen_tiles
from domino.search import sample_worlds
from domino.tiles import TILE_INDEX

import torch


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


def test_worlds_keep_room_for_later_tiles():
    v = DominoEnv(1, seed=0, modes=[2]).view()
    tiles = [TILE_INDEX[(s, s)] for s in (0, 1, 2)]
    hand = torch.ones_like(v.hand)
    hand[:, tiles] = False
    since = v.since.clone()
    since[:, 1, [1, 2]] = 0
    since[:, 2, 0] = 0
    since[:, 3, [0, 1, 2]] = 0
    v = v._replace(hand=hand, since=since, counts=torch.tensor([[25, 1, 1, 0]]),
                   boneyard=torch.tensor([1]))
    read = torch.zeros(1, 28, 4)
    # All three tiles have two choices. Taking the yard for tile 0 and seat 2
    # for tile 1 can strand tile 2, even though a legal allocation exists.
    read[:, tiles[0], 3] = 20
    read[:, tiles[1], 1] = 20
    for seed in range(12):
        owner = sample_worlds(v, read, torch.Generator().manual_seed(seed))
        assert owner[0, tiles[0]] == 1
        assert sorted(owner[0, tiles[1:]].tolist()) == [2, 4]


def test_evaluation_only_queries_the_bot_for_each_turn(monkeypatch):
    from domino import evaluate

    step = evaluate.DominoEnv.step
    view = evaluate.DominoEnv.view
    expected = {}

    def traced_view(self):
        v = view(self)
        mine, _ = evaluate._seat_plan(3, self.B, self.device)
        side = mine[self.idx, self.cur]
        expected.update(candidate=v.hand[live & side], rival=v.hand[live & ~side])
        return v

    def bot(name):
        def act(v, gen):
            assert torch.equal(v.hand, expected.pop(name))
            return v.legal.long().argmax(1)
        return act

    def trace(self, action):
        assert all(len(hand) == 0 for hand in expected.values())
        result = step(self, action)
        live.logical_and_(~result.done)
        return result

    live = torch.ones(8, dtype=torch.bool)
    monkeypatch.setattr(evaluate.DominoEnv, "view", traced_view)
    monkeypatch.setattr(evaluate.DominoEnv, "step", trace)
    play_rounds(bot("candidate"), bot("rival"), 3, deals=4)


def test_match_deals_are_independent_of_bot_randomness():
    def first(v, gen):
        return v.legal.long().argmax(1)

    def same_with_extra_randomness(v, gen):
        torch.rand(29, generator=gen)
        return first(v, gen)

    reference = play_matches(first, first, 8, matches=24, seed=12)
    assert play_matches(same_with_extra_randomness, first, 8, matches=24, seed=12) == reference


def test_search_reuses_yard_order_for_each_move(monkeypatch):
    from domino import search
    from domino.model import PolicyNet

    env = DominoEnv(1, seed=5, modes=[0])
    decks = []
    build = search.world_env

    def record(*args, **kwargs):
        world = build(*args, **kwargs)
        decks.extend(world.deck[:, -14:].clone())
        return world

    monkeypatch.setattr(search, "world_env", record)
    search.search_policy(PolicyNet(16, 1), worlds=3, chunk=3)(
        env.view(), torch.Generator().manual_seed(2)
    )
    assert len(decks) == 7 * 3
    assert all(torch.equal(deck, decks[i % 3]) for i, deck in enumerate(decks))


def test_expert_ignores_hidden_tiles():
    from domino.search import expert_bot
    from tests.test_no_leak import play_some, shuffle_hidden

    env, expert = play_some(48, 3, 6), expert_bot(4)
    before = expert(env.view(), torch.Generator().manual_seed(1))
    shuffle_hidden(env, 2)
    assert torch.equal(before, expert(env.view(), torch.Generator().manual_seed(1)))
