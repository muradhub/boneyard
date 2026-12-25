"""Turns a `View` into network features. Mirrored exactly by web/js/encoder.js."""
import torch
import torch.nn.functional as F

from .env import View, ends_sum
from .tiles import Tables

LAYOUT = [
    ("own_hand", 28),
    ("played_by", 4 * 28),
    ("unseen", 28),
    ("ends", 2 * 7),
    ("end_double", 2),
    ("board_empty", 1),
    ("sum_mod5", 5),
    ("sum", 1),
    ("counts", 4),
    ("count_low", 4 * 3),
    ("maybe_suit", 4 * 7),
    ("void_suit", 4 * 7),
    ("boneyard", 1),
    ("own_suits", 7),
    ("unseen_suits", 7),
    ("own_pips", 1),
    ("variant", 3),
    ("table", 4),
]
OBS_DIM = sum(n for _, n in LAYOUT)


def unseen_tiles(v: View) -> torch.Tensor:
    return ~(v.hand | v.played_by.any(1))


def encode(v: View) -> torch.Tensor:
    T = Tables(v.hand.device)
    B = v.hand.shape[0]
    has = T.has[:7].float()
    empty = v.n_played == 0
    unseen = unseen_tiles(v)
    s = ends_sum(v.ends, v.end_double, v.n_played)
    held = v.counts.clamp(min=1)[..., None]
    maybe = torch.minimum(v.since, v.counts[..., None]) / held
    parts = [
        v.hand,
        v.played_by.flatten(1),
        unseen,
        F.one_hot(v.ends, 8)[..., :7].flatten(1),
        v.end_double,
        empty[:, None],
        F.one_hot(s % 5, 5) * (~empty)[:, None],
        s[:, None] / 24,
        v.counts / 7,
        (v.counts[..., None] == torch.arange(1, 4, device=v.hand.device)).flatten(1),
        maybe.flatten(1),
        ((v.since == 0) & v.present[..., None]).flatten(1),
        v.boneyard[:, None] / 14,
        v.hand.float() @ has.T / 7,
        unseen.float() @ has.T / 7,
        (v.hand * T.pips).sum(-1, keepdim=True) / 42,
        F.one_hot(v.variant, 3),
        F.one_hot(v.table, 4),
    ]
    out = torch.cat([p.float().view(B, -1) for p in parts], -1)
    assert out.shape[1] == OBS_DIM
    return out
