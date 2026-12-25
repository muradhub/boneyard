"""Batched domino engine.

Every table in the batch advances one *decision* per `step`. Forced draws and passes are
resolved inside the engine, so whoever is to act always has at least one legal tile.

Hidden state lives on `DominoEnv`. Players never receive the env: they receive `View`,
which holds the acting seat's own hand plus information everybody at the table can see.
`tests/test_no_leak.py` checks that shuffling the hidden tiles never changes a view.
"""
from __future__ import annotations

from typing import NamedTuple, Optional, Sequence

import torch

from .tiles import BLOCK, FIVES, MAX_SEATS, NUM_MODES, NUM_TILES, TEAMS, Tables

UNKNOWN = NUM_TILES  # `since` value meaning "nothing is known about this suit"


class View(NamedTuple):
    """What the acting player may legally know. Seats are relative: 0 is the player."""

    hand: torch.Tensor        # [B, 28] bool, own tiles only
    played_by: torch.Tensor   # [B, 4, 28] bool, tiles on the table by who played them
    counts: torch.Tensor      # [B, 4] tiles held by each seat
    since: torch.Tensor       # [B, 4, 7] tiles drawn since the seat was shown void in a suit
    present: torch.Tensor     # [B, 4] bool, seat exists at this table
    ends: torch.Tensor        # [B, 2] open values, 7 on an empty board
    end_double: torch.Tensor  # [B, 2] bool, the end tile is a double
    n_played: torch.Tensor    # [B]
    boneyard: torch.Tensor    # [B] tiles left face down (dead tiles in Block)
    variant: torch.Tensor     # [B]
    table: torch.Tensor       # [B]
    legal: torch.Tensor       # [B, 56] bool


class StepResult(NamedTuple):
    reward: torch.Tensor        # [B, 4] zero-sum utility for every absolute seat
    points: torch.Tensor        # [B, 4] points scored by every seat in this step
    done: torch.Tensor          # [B] bool, the round ended
    winner: torch.Tensor        # [B] winning seat, -1 for a tied block or an unfinished round
    final_owner: torch.Tensor   # [B, 28] who held or played each tile once the round is
    #                             over and hands are shown (4 = boneyard, -1 = not finished)


def ends_sum(ends, end_double, n_played):
    """Open pip count as used by Fives. A lone double counts once, not twice."""
    v = ends * (1 + end_double.long())
    total = v.sum(-1)
    lone_double = (n_played == 1) & end_double[:, 0]
    total = torch.where(lone_double, ends[:, 0] * 2, total)
    return torch.where(n_played == 0, torch.zeros_like(total), total)


def legal_actions(hand, ends, end_double, n_played, variant, T: Tables):
    """[B, 56] mask. Interchangeable placements are listed once, on side 0."""
    left = hand & T.has[ends[:, 0]]
    right = hand & T.has[ends[:, 1]]
    same = (ends[:, 0] == ends[:, 1]) & (
        (variant != FIVES) | (end_double[:, 0] == end_double[:, 1])
    )
    right = right & ~same[:, None]
    empty = (n_played == 0)[:, None]
    left = torch.where(empty, hand, left)
    right = right & ~empty
    return torch.stack([left, right], -1).flatten(1)


class DominoEnv:
    def __init__(
        self,
        num_envs: int,
        device="cpu",
        seed: Optional[int] = None,
        modes: Optional[Sequence[int]] = None,
        mode_weights: Optional[Sequence[float]] = None,
        winner_leads: bool = False,
        win_bonus: float = 0.0,
    ):
        self.B, self.device = num_envs, torch.device(device)
        self.T = Tables(self.device)
        self.gen = torch.Generator(device=self.device)
        self.gen.manual_seed(seed if seed is not None else torch.seed() % (2**31))
        w = torch.zeros(NUM_MODES)
        modes = list(range(NUM_MODES)) if modes is None else list(modes)
        w[modes] = 1.0 if mode_weights is None else torch.tensor(mode_weights, dtype=torch.float)
        self.mode_p = (w / w.sum()).to(self.device)
        self.winner_leads, self.win_bonus = winner_leads, win_bonus

        B, d = num_envs, self.device
        self.idx = torch.arange(B, device=d)
        self.variant = torch.zeros(B, dtype=torch.long, device=d)
        self.table = torch.zeros(B, dtype=torch.long, device=d)
        self.n = torch.full((B,), 2, device=d)
        self.hands = torch.zeros(B, MAX_SEATS, NUM_TILES, dtype=torch.bool, device=d)
        self.played_by = torch.zeros_like(self.hands)
        self.deck = torch.zeros(B, NUM_TILES, dtype=torch.long, device=d)
        self.ptr = torch.zeros(B, dtype=torch.long, device=d)
        self.ends = torch.full((B, 2), 7, device=d)
        self.end_double = torch.zeros(B, 2, dtype=torch.bool, device=d)
        self.n_played = torch.zeros(B, dtype=torch.long, device=d)
        self.since = torch.full((B, MAX_SEATS, 7), UNKNOWN, device=d)
        self.cur = torch.zeros(B, dtype=torch.long, device=d)
        self.last_winner = torch.full((B,), -1, device=d)
        self.last_starter = torch.zeros(B, dtype=torch.long, device=d)
        self.reset()

    # ------------------------------------------------------------------ dealing
    def reset(self, which=None, mode=None, deck=None, starter=None):
        """Deal new rounds for `which` (index tensor, default all)."""
        d, T = self.device, self.T
        e = self.idx if which is None else which
        k = e.numel()
        if k == 0:
            return
        if mode is None:
            mode = torch.multinomial(self.mode_p, k, replacement=True, generator=self.gen)
        else:
            mode = torch.as_tensor(mode, device=d).expand(k)
        variant, table = mode // 4, mode % 4
        n, hs = T.seats[table], T.hand_size[variant, table]
        if deck is None:
            deck = torch.rand(k, NUM_TILES, device=d, generator=self.gen).argsort(-1)
        if starter is None:
            starter = (torch.rand(k, device=d, generator=self.gen) * n).long().clamp(max=3)
            if self.winner_leads and which is not None:
                lw = self.last_winner[e]
                lead = torch.where(lw >= 0, lw, self.last_starter[e])
                starter = torch.where(lead < n, lead, starter)

        pos = torch.arange(NUM_TILES, device=d)[None].expand(k, -1)
        dealt = pos < (n * hs)[:, None]
        owner = torch.where(dealt, pos // hs[:, None], 0)
        hands = torch.zeros(k, MAX_SEATS * NUM_TILES, dtype=torch.bool, device=d)
        hands.scatter_(1, owner * NUM_TILES + deck, dealt)

        self.variant[e], self.table[e], self.n[e] = variant, table, n
        self.hands[e] = hands.view(k, MAX_SEATS, NUM_TILES)
        self.played_by[e] = False
        self.deck[e], self.ptr[e] = deck, n * hs
        self.ends[e], self.end_double[e], self.n_played[e] = 7, False, 0
        self.since[e] = UNKNOWN
        self.cur[e] = self.last_starter[e] = starter

    # ------------------------------------------------------------------ observing
    def view(self) -> View:
        T, i = self.T, self.idx
        rel = torch.arange(MAX_SEATS, device=self.device)[None]
        present = rel < self.n[:, None]
        seat = torch.where(present, (self.cur[:, None] + rel) % self.n[:, None], rel)
        hand = self.hands[i, self.cur]
        counts = self.hands.sum(-1)
        ii = i[:, None]
        return View(
            hand=hand,
            played_by=self.played_by[ii, seat] & present[..., None],
            counts=counts[ii, seat] * present,
            since=self.since[ii, seat],
            present=present,
            ends=self.ends.clone(),
            end_double=self.end_double.clone(),
            n_played=self.n_played.clone(),
            boneyard=NUM_TILES - self.ptr,
            variant=self.variant.clone(),
            table=self.table.clone(),
            legal=legal_actions(hand, self.ends, self.end_double, self.n_played, self.variant, T),
        )

    # ------------------------------------------------------------------ playing
    def step(self, action: torch.Tensor, auto_reset: bool = True) -> StepResult:
        T, i, d = self.T, self.idx, self.device
        p, tile, side = self.cur, action >> 1, action & 1
        a, b = T.a[tile], T.b[tile]
        first, dbl = self.n_played == 0, a == b

        new_end = torch.where(a == self.ends[i, side], b, a)
        self.ends[i, side] = new_end
        self.end_double[i, side] = dbl
        self.ends = torch.where(first[:, None], torch.stack([a, b], -1), self.ends)
        self.end_double = torch.where(first[:, None], dbl[:, None], self.end_double)
        self.hands[i, p, tile] = False
        self.played_by[i, p, tile] = True
        self.n_played = self.n_played + 1

        points = torch.zeros(self.B, MAX_SEATS, dtype=torch.long, device=d)
        s = ends_sum(self.ends, self.end_double, self.n_played)
        points[i, p] = torch.where((self.variant == FIVES) & (s % 5 == 0), s, 0)

        out = ~self.hands[i, p].any(-1)
        blocked = self._advance(~out)
        done = out | blocked
        winner = torch.full((self.B,), -1, device=d)
        final_owner = torch.full((self.B, NUM_TILES), -1, device=d)
        if done.any():
            end_points, w = self._settle(p, out)
            points = points + end_points * done[:, None]
            winner = torch.where(done, w, winner)
            held = self.hands | self.played_by
            owner = torch.where(held.any(1), held.int().argmax(1), MAX_SEATS)
            final_owner = torch.where(done[:, None], owner, final_owner)

        reward = self.utility(points.float(), winner, done)
        if auto_reset and done.any():
            self.last_winner = torch.where(done, winner, self.last_winner)
            self.reset(done.nonzero().squeeze(-1))
        return StepResult(reward, points, done, winner, final_owner)

    def _advance(self, active):
        """Pass the turn, resolving forced draws and passes. Returns the blocked tables."""
        T, i = self.T, self.idx
        pos = torch.arange(NUM_TILES, device=self.device)[None]
        passes = torch.zeros_like(self.cur)
        blocked = torch.zeros_like(active)
        for _ in range(MAX_SEATS):
            self.cur = torch.where(active, (self.cur + 1) % self.n, self.cur)
            match = T.has[self.ends[:, 0]] | T.has[self.ends[:, 1]]  # [B, 28]
            stuck = active & ~(self.hands[i, self.cur] & match).any(-1)
            if not stuck.any():
                return blocked
            # Draw from the boneyard until something fits or it is empty.
            face_down = pos >= self.ptr[:, None]
            hit = face_down & match.gather(1, self.deck)
            found = hit.any(-1)
            stop = torch.where(found, hit.int().argmax(-1) + 1, NUM_TILES)
            draws = stuck & (self.variant != BLOCK)
            stop = torch.where(draws, stop, self.ptr)
            taken = face_down & (pos < stop[:, None])
            got = torch.zeros_like(taken).scatter(1, self.deck, taken)
            self.hands[i, self.cur] |= got
            drawn = stop - self.ptr
            self.ptr = stop
            # Everything this seat holds, apart from a fitting last draw it must now play,
            # is known to miss both ends. Older voids are weakened by the unseen draws.
            s = self.since[i, self.cur]
            s = (s + drawn[:, None]).clamp(max=UNKNOWN)
            known = torch.zeros_like(s, dtype=torch.bool)
            known[i, self.ends[:, 0].clamp(max=6)] = True
            known[i, self.ends[:, 1].clamp(max=6)] = True
            s = torch.where(known & stuck[:, None], 0, s)
            self.since[i, self.cur] = s
            passed = stuck & ~(draws & found)
            passes = passes + passed
            blocked = blocked | (passed & (passes >= self.n))
            active = passed & ~blocked
        return blocked

    def _settle(self, mover, out):
        """Round-end points for every seat and the winning seat (-1 when a block is tied)."""
        T, i = self.T, self.idx
        pips = (self.hands * T.pips).sum(-1)  # [B, 4]
        total = pips.sum(-1)
        rel = torch.arange(MAX_SEATS, device=self.device)[None]
        teams = self.table == TEAMS

        # Blocked, free-for-all: the single lightest hand wins the difference.
        masked = torch.where(rel < self.n[:, None], pips, 10_000)
        low, low_seat = masked.min(-1)
        unique = (masked == low[:, None]).sum(-1) == 1
        solo_w = torch.where(unique, low_seat, -1)
        solo_p = torch.where(unique, total - 2 * low, 0).clamp(min=0)
        # Blocked, teams: the lighter partnership wins the difference.
        t0, t1 = pips[:, 0] + pips[:, 2], pips[:, 1] + pips[:, 3]
        lighter = torch.where(t0 < t1, 0, 1)
        partner_low = pips[i, lighter] <= pips[i, lighter + 2]
        team_w = torch.where(t0 == t1, -1, torch.where(partner_low, lighter, lighter + 2))
        blk_w = torch.where(teams, team_w, solo_w)
        blk_p = torch.where(teams, (t0 - t1).abs(), solo_p)

        opp = torch.where(mover % 2 == 0, t1, t0)
        out_p = torch.where(teams, opp, total)
        w = torch.where(out, mover, blk_w)
        pts = torch.where(out, out_p, blk_p)
        pts = torch.where(self.variant == FIVES, (pts + 2) // 5 * 5, pts)
        points = torch.zeros(self.B, MAX_SEATS, dtype=torch.long, device=self.device)
        points[i, w.clamp(min=0)] = torch.where(w >= 0, pts, 0)
        return points, w

    def utility(self, points, winner, done):
        """Zero-sum payoff: own side's points minus the average rival's."""
        rel = torch.arange(MAX_SEATS, device=self.device)[None]
        present = rel < self.n[:, None]
        teams = (self.table == TEAMS)[:, None]
        value = points / self.T.scale[self.table][:, None]
        if self.win_bonus:
            won = (rel == winner[:, None]) & done[:, None]
            value = value + self.win_bonus * won
        total = value.sum(-1, keepdim=True)
        solo = value - (total - value) / (self.n[:, None] - 1)
        own = value + value[:, [2, 3, 0, 1]]
        side = own - (total - own)
        return torch.where(teams, side, solo) * present
