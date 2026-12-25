from domino.bots import club_bot, greedy_bot, random_bot
from domino.env import DominoEnv
from domino.evaluate import play_matches, play_rounds
from domino.obs import unseen_tiles
from domino.search import sample_worlds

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
