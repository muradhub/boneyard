"""Double-six tile tables shared by the engine, the bots and the encoder."""
import torch

NUM_TILES = 28
NUM_ACTIONS = 56  # tile * 2 + side
MAX_SEATS = 4

TILES = [(a, b) for a in range(7) for b in range(a, 7)]
TILE_INDEX = {t: i for i, t in enumerate(TILES)}

# Rule sets
DRAW, BLOCK, FIVES = 0, 1, 2
VARIANTS = ["draw", "block", "fives"]

# Tables
DUEL, THREE, FOUR, TEAMS = 0, 1, 2, 3
TABLES = ["1v1", "3p", "4p", "2v2"]
TABLE_SEATS = [2, 3, 4, 4]

NUM_MODES = len(VARIANTS) * len(TABLES)
MODE_NAMES = [f"{v}-{t}" for v in VARIANTS for t in TABLES]

# Typical size of a round score per table; keeps rewards near unit scale.
REWARD_SCALE = [25.0, 40.0, 60.0, 40.0]


def hand_size(variant: int, table: int) -> int:
    return 7 if (table == DUEL or variant == BLOCK) else 5


class Tables:
    """Constant lookup tensors on one device."""

    _cache: dict = {}

    def __new__(cls, device):
        key = str(device)
        if key not in cls._cache:
            t = super().__new__(cls)
            t.a = torch.tensor([x[0] for x in TILES], device=device)
            t.b = torch.tensor([x[1] for x in TILES], device=device)
            t.pips = t.a + t.b
            t.is_double = t.a == t.b
            suit = torch.arange(7, device=device)[:, None]
            has = (t.a[None] == suit) | (t.b[None] == suit)  # [7, 28]
            # Row 7 is used for an empty board, where nothing "matches".
            t.has = torch.cat([has, torch.zeros(1, 28, dtype=torch.bool, device=device)])
            t.seats = torch.tensor(TABLE_SEATS, device=device)
            t.hand_size = torch.tensor(
                [[hand_size(v, k) for k in range(4)] for v in range(3)], device=device
            )
            t.scale = torch.tensor(REWARD_SCALE, device=device)
            cls._cache[key] = t
        return cls._cache[key]
