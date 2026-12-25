"""Lookahead for the strongest level, without peeking.

The searcher never touches the real hidden tiles. It deals the tiles it cannot see at
random, weighted by the network's own reading of the table and consistent with every pass
and draw, then plays each candidate move out with the policy and averages the result.
"""
import torch
import torch.nn.functional as F

from .bots import club_bot, net_policy
from .env import DominoEnv, View
from .model import masked_logits
from .obs import encode, unseen_tiles
from .tiles import MAX_SEATS, NUM_TILES, Tables


def sample_worlds(v: View, read_logits, gen):
    """Deal unseen tiles to rivals and boneyard. Returns owner [B, 28] (rel. seat, 4 = yard).

    Tiles are placed most constrained first. Gumbel noise on the reading gives a random but
    plausible deal. Every assignment leaves a feasible allocation of the remaining
    tiles, subject to capacity and known voids."""
    T = Tables(v.hand.device)
    B, d = v.hand.shape[0], v.hand.device
    i = torch.arange(B, device=d)
    unseen = unseen_tiles(v)
    has = T.has[:7]
    # A seat cannot hold a tile whose suit it is known void in (no draws since).
    void = (v.since == 0)[:, 1:]  # [B, 3, 7]
    barred = (void[:, :, :, None] & has[None, None]).any(2)  # [B, 3, 28]
    room = torch.cat([v.counts[:, 1:], v.boneyard[:, None]], 1).clone()  # [B, 4]
    ok = torch.cat([~barred, torch.ones(B, 1, NUM_TILES, dtype=torch.bool, device=d)], 1)
    ok &= room[..., None] > 0
    bits = 1 << torch.arange(MAX_SEATS, device=d)
    subsets = torch.arange(1, (1 << MAX_SEATS) - 1, device=d)
    members = (subsets[:, None] & bits) != 0  # [14, 4], proper nonempty subsets of owners
    eligible = (ok * bits[None, :, None]).sum(1)
    confined = (eligible[..., None] & subsets) == eligible[..., None]
    # Hall's condition with capacities: every subset must have space for the
    # tiles with no eligible owner outside it. Total space equals total tiles.
    slack = (room[:, None] * members).sum(-1) - (confined & unseen[..., None]).sum(1)
    if ((slack < 0).any() | (room.sum(1) != unseen.sum(1)).any()).item():
        raise ValueError("Public hand counts and voids leave no feasible deal")
    score = F.log_softmax(read_logits, -1).transpose(1, 2)  # [B, 4, 28]
    u = torch.rand(score.shape, device=d, generator=gen).clamp_min(1e-9)
    score = score - torch.log(-torch.log(u))
    freedom = ok.sum(1).float()
    freedom += torch.rand(freedom.shape, device=d, generator=gen) * 0.5
    order = freedom.masked_fill(~unseen, 1e9).argsort(-1)
    owner = torch.full((B, NUM_TILES), -1, device=d)
    for k in range(int(unseen.sum(-1).max())):
        t = order[:, k]
        live = unseen[i, t]
        slack += confined[i, t] & live[:, None]
        reserved = ((slack == 0)[..., None] & members).any(1)
        fits = (room > 0) & ok[i, :, t] & ~reserved
        who = score[i, :, t].masked_fill(~fits, -torch.inf).argmax(-1)
        owner[i, t] = torch.where(live, who + 1, owner[i, t])
        room[i, who] -= live.long()
        slack -= (members[:, who].T & live[:, None]).long()
    return owner


def world_env(v: View, owner, deck, gen) -> DominoEnv:
    """An imagined table in which the searcher sits in seat 0."""
    B, d = v.hand.shape[0], v.hand.device
    env = DominoEnv(B, d, seed=0)
    env.gen = gen
    rel = torch.arange(MAX_SEATS, device=d)[None, :, None]
    env.variant, env.table = v.variant.clone(), v.table.clone()
    env.n = env.T.seats[v.table]
    env.hands = owner[:, None] == rel
    env.hands[:, 0] = v.hand
    env.played_by = v.played_by.clone()
    env.deck = deck
    env.ptr = NUM_TILES - v.boneyard
    env.ends, env.end_double = v.ends.clone(), v.end_double.clone()
    env.n_played, env.since = v.n_played.clone(), v.since.clone()
    env.cur = torch.zeros(B, dtype=torch.long, device=d)
    return env


def search_policy(net, worlds=32, prior=0.15, greedy_rollouts=False, chunk=65536):
    """The network plus lookahead. `prior` keeps a pull towards the network's own choice."""
    return _lookahead(lambda v: net(encode(v)), net_policy(net, greedy_rollouts), worlds, prior, chunk)


def expert_bot(worlds=32, chunk=65536):
    """The toughest rival without learning: remembers every pass and draw, imagines deals
    that fit them, and plays each candidate move out with club-level play on all sides."""

    def guess(v):
        B, d = v.hand.shape[0], v.hand.device
        return torch.zeros(B, 56, device=d), torch.zeros(B, NUM_TILES, MAX_SEATS, device=d)

    return _lookahead(guess, club_bot, worlds, 0.0, chunk)


def _lookahead(guess, play, worlds, prior, chunk):
    """guess(view) -> (move logits, tile reading); play(view, gen) -> action in playouts."""

    @torch.no_grad()
    def act(v: View, gen=None):
        logits, read = guess(v)
        logits = masked_logits(logits, v.legal)
        logp = F.log_softmax(logits, -1)
        best = logits.argmax(-1)
        rows, acts = v.legal.nonzero(as_tuple=True)
        many = v.legal.sum(-1)[rows] > 1
        rows, acts = rows[many], acts[many]
        if rows.numel() == 0:
            return best
        d = v.hand.device
        # The same imagined deals are used for every move of a position.
        need, slot = rows.unique(return_inverse=True)
        root = View(*(x[need].repeat_interleave(worlds, 0) for x in v))
        owner = sample_worlds(root, read[need].repeat_interleave(worlds, 0), gen)
        noise = torch.rand(owner.shape, device=d, generator=gen)
        deck = (noise + (owner == MAX_SEATS)).argsort(-1).view(len(need), worlds, NUM_TILES)
        owner = owner.view(len(need), worlds, NUM_TILES)
        total = torch.zeros(rows.numel(), device=d)
        per = max(1, chunk // worlds)
        for s in range(0, rows.numel(), per):
            r, a, k = rows[s:s + per], acts[s:s + per], slot[s:s + per]
            vv = View(*(x[r].repeat_interleave(worlds, 0) for x in v))
            env = world_env(vv, owner[k].flatten(0, 1), deck[k].flatten(0, 1), gen)
            util = torch.zeros(env.B, device=d)
            live = torch.ones(env.B, dtype=torch.bool, device=d)
            action = a.repeat_interleave(worlds)
            while True:
                res = env.step(action)
                util += res.reward[:, 0] * live
                live &= ~res.done
                if not live.any():
                    break
                action = play(env.view(), gen)
            total[s:s + per] = util.view(-1, worlds).mean(1)
        q = torch.full(v.legal.shape, -1e9, device=d)
        q[rows, acts] = total + prior * logp[rows, acts].clamp(min=-10) / 3
        return torch.where(v.legal.sum(-1) > 1, q.argmax(-1), best)

    return act
