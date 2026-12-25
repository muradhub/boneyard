"""Turns a `View` into network features. Mirrored exactly by web/js/encoder.js."""
import torch
import torch.nn.functional as F

from .env import View, ends_sum
from .tiles import FIVES, Tables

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
OFFSETS = {name: sum(n for _, n in LAYOUT[:i]) for i, (name, _) in enumerate(LAYOUT)}
ENDS = OFFSETS["ends"]
MOVE_DIM = 8  # features of the board a move leaves behind


def canonical_ends(x):
    """Order the ends by pip, then by double status."""
    left, right = x[:, ENDS:ENDS + 14].split(7, dim=-1)
    doubles = x[:, ENDS + 14:ENDS + 16]
    a, b = left.argmax(-1), right.argmax(-1)
    fives = x[:, OFFSETS["variant"] + FIVES].bool()
    swap = (a > b) | ((a == b) & (doubles[:, 0] > doubles[:, 1]))
    end_features = torch.cat((right, left, doubles.flip(-1)), -1)
    canonical = torch.where(swap[:, None], end_features, x[:, ENDS:ENDS + 16])
    # The engine keeps interchangeable moves on physical side 0.
    return torch.cat((x[:, :ENDS], canonical, x[:, ENDS + 16:]), -1), swap & ((a != b) | fives)


def unseen_tiles(v: View) -> torch.Tensor:
    return ~(v.hand | v.played_by.any(1))


def move_features(x):
    """Public features of each resulting board, zeroed for illegal placements."""
    t = Tables(x.device)
    a, b = t.a[None, :, None], t.b[None, :, None]
    ends_at, double_at = OFFSETS["ends"], OFFSETS["end_double"]
    ends = x[:, ends_at:double_at].reshape(-1, 2, 7).argmax(-1)[:, None, :]
    doubles = x[:, double_at:double_at + 2].long()[:, None, :]
    empty = x[:, OFFSETS["board_empty"]].bool()[:, None, None]
    fives = x[:, OFFSETS["variant"] + FIVES].bool()[:, None, None]
    legal = ((ends == a) | (ends == b)) & ~empty
    same = (ends[..., :1] == ends[..., 1:]) & (
        ~fives | (doubles[..., :1] == doubles[..., 1:])
    )
    left = legal[..., :1] | empty
    right = legal[..., 1:] & ~same
    legal = torch.cat((left, right), -1) & x[:, :28, None].bool()

    new = torch.where(empty | (a == ends), b, a)
    other = torch.where(empty, a, ends.flip(-1)).expand_as(new)
    double = (a == b).expand_as(new)
    total = torch.where(empty, a + b, new * (1 + double.long()) + other * (1 + doubles.flip(-1)))
    points = torch.where(fives & (total % 5 == 0), total, 0)
    suits_at = OFFSETS["own_suits"]
    suits = x[:, suits_at:suits_at + 7]
    used_other = ((other == a) | (other == b)).flatten(1)
    new, other = new.flatten(1), other.flatten(1)
    own_new = suits.gather(1, new) - 1 / 7
    own_other = suits.gather(1, other) - used_other / 7
    void_at = OFFSETS["void_suit"] + 7
    next_void = x[:, void_at:void_at + 7]
    second_void = x[:, void_at + 7:void_at + 14]
    return torch.stack((
        new / 6, other / 6, own_new, own_other * (new != other),
        points.flatten(1) / 24, next_void.gather(1, new) * next_void.gather(1, other),
        second_void.gather(1, new) * second_void.gather(1, other), double.flatten(1),
    ), dim=-1) * legal.flatten(1)[..., None]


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
