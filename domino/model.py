"""Policy, value and tile-reading networks. All of them take only `encode(view)`."""
import torch
import torch.nn as nn
import torch.nn.functional as F

from .obs import MOVE_DIM, OBS_DIM, canonical_ends, move_features
from .tiles import NUM_ACTIONS, NUM_TILES

READ_CLASSES = 4  # next seat, second seat, third seat, boneyard


class Trunk(nn.Module):
    def __init__(self, hidden, blocks):
        super().__init__()
        self.inp = nn.Linear(OBS_DIM, hidden)
        self.norms = nn.ModuleList(nn.LayerNorm(hidden) for _ in range(blocks + 1))
        self.fc = nn.ModuleList(nn.Linear(hidden, hidden) for _ in range(blocks))
        for m in [self.inp, *self.fc]:
            nn.init.orthogonal_(m.weight, 2**0.5)
            nn.init.zeros_(m.bias)

    def forward(self, x):
        h = F.relu(self.inp(x))
        for norm, fc in zip(self.norms, self.fc):
            h = h + F.relu(fc(norm(h)))
        return self.norms[-1](h)


class PolicyNet(nn.Module):
    """Shipped to the browser: action logits plus a guess at who ends up with each tile."""

    def __init__(self, hidden=384, blocks=3):
        super().__init__()
        self.hidden, self.blocks = hidden, blocks
        self.trunk = Trunk(hidden, blocks)
        self.pi = nn.Linear(hidden, NUM_ACTIONS)
        self.read = nn.Linear(hidden, NUM_TILES * READ_CLASSES)
        nn.init.orthogonal_(self.pi.weight, 0.01)
        nn.init.zeros_(self.pi.bias)
        self.move = nn.Linear(hidden, MOVE_DIM)
        nn.init.zeros_(self.move.weight)
        nn.init.zeros_(self.move.bias)

    def forward(self, obs):
        obs, swap = canonical_ends(obs)
        h = self.trunk(obs)
        bias = torch.bmm(move_features(obs), self.move(h).unsqueeze(-1)).squeeze(-1)
        logits = (self.pi(h) + bias).view(-1, NUM_TILES, 2)
        physical = torch.where(swap[:, None, None], logits.flip(-1), logits)
        return physical.flatten(1), self.read(h).view(-1, NUM_TILES, READ_CLASSES)


class ValueNet(nn.Module):
    """Training only. Sees exactly the same features as the policy, never hidden tiles."""

    def __init__(self, hidden=384, blocks=3):
        super().__init__()
        self.trunk = Trunk(hidden, blocks)
        self.v = nn.Linear(hidden, 1)
        nn.init.orthogonal_(self.v.weight, 1.0)
        nn.init.zeros_(self.v.bias)

    def forward(self, obs):
        return self.v(self.trunk(canonical_ends(obs)[0])).squeeze(-1)


def masked_logits(logits, legal):
    return logits.masked_fill(~legal, -1e9)
