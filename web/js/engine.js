// One round of dominoes. Same rules as domino/env.py; parity is tested against it. The four-ended
// chain (`cross`) is the one rule Python does not have: the network never trained with it.
import { TILES, PIPS, HAS, BLOCK, FIVES, TEAMS, SEATS, UNKNOWN, handSize } from './tiles.js';

export function shuffledDeck(random = Math.random) {
  const d = Array.from({ length: 28 }, (_, i) => i);
  for (let i = 27; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

/** Open pip count as used by Fives. A lone double counts once, not twice, and the sides of the
 *  first double (`bare`) count for nothing until a tile lies there. */
export function endsSum(ends, endDouble, nPlayed, bare = []) {
  if (nPlayed === 0) return 0;
  if (nPlayed === 1 && endDouble[0]) return ends[0] * 2;
  return ends.reduce((sum, v, s) => sum + (bare.includes(s) ? 0 : v * (endDouble[s] ? 2 : 1)), 0);
}

/**
 * The chain after `tile` goes on `side`. With four ends, the first double becomes the spinner; once
 * it has a neighbour on both sides (`need` is empty) two more ends open, above and below it.
 */
export function extend({ ends, endDouble, nPlayed, cross }, tile, side) {
  const [a, b] = TILES[tile], double = a === b, first = nPlayed === 0;
  const next = {
    ends: first ? [a, b] : ends.map((v, s) => (s !== side ? v : a === v ? b : a)),
    endDouble: first ? [double, double] : endDouble.map((d, s) => (s === side ? double : d)),
    nPlayed: nPlayed + 1,
    cross: cross && { spinner: cross.spinner, need: [...cross.need], bare: cross.bare.filter((s) => s !== side) },
  };
  const c = next.cross;
  if (!c) return next;
  if (c.spinner < 0) {
    if (double) [c.spinner, c.need] = [tile, first ? [0, 1] : [side]];
  } else if (c.need.includes(side)) {
    c.need = c.need.filter((s) => s !== side);
    if (!c.need.length) {
      const v = TILES[c.spinner][0];
      next.ends.push(v, v);
      next.endDouble.push(false, false);
      c.bare = [2, 3];
    }
  }
  return next;
}

export class Round {
  constructor({ variant, table, deck = shuffledDeck(), starter = 0, cross = false }) {
    this.variant = variant;
    this.table = table;
    this.n = SEATS[table];
    const hs = handSize(variant, table);
    this.hands = Array.from({ length: this.n }, (_, s) => deck.slice(s * hs, (s + 1) * hs));
    this.yard = deck.slice(this.n * hs);
    this.playedBy = Array.from({ length: this.n }, () => []);
    this.ends = [7, 7];
    this.endDouble = [false, false];
    this.nPlayed = 0;
    this.cross = cross ? { spinner: -1, need: [], bare: [] } : null; // public, like the ends
    this.since = Array.from({ length: this.n }, () => new Array(7).fill(UNKNOWN));
    this.cur = starter;
    this.points = new Array(this.n).fill(0);
    this.over = false;
    this.winner = -1;
    this.blocked = false;
  }

  fits(tile, side) {
    return this.nPlayed === 0 || HAS[this.ends[side]][tile];
  }

  canPlay(seat) {
    return this.hands[seat].some((t) => this.ends.some((_, s) => this.fits(t, s)));
  }

  /** Sides (0 left, 1 right, 2 above and 3 below the first double) a tile may go on. */
  sides(tile) {
    if (this.nPlayed === 0) return [0];
    return [...this.ends.keys()].filter((s) => this.fits(tile, s));
  }

  /** Current seat plays a tile. Returns the public events in order. */
  play(tile, side) {
    const p = this.cur, hand = this.hands[p], at = hand.indexOf(tile);
    if (this.over || at < 0 || !(side in this.ends) || !this.fits(tile, side)) throw new Error('illegal move');
    hand.splice(at, 1);
    this.playedBy[p].push(tile);
    Object.assign(this, extend(this, tile, side));
    const events = [{ type: 'play', seat: p, tile, side }];
    const s = endsSum(this.ends, this.endDouble, this.nPlayed, this.cross?.bare);
    if (this.variant === FIVES && s > 0 && s % 5 === 0) {
      this.points[p] += s;
      events.push({ type: 'score', seat: p, points: s });
    }
    if (hand.length === 0) return this._finish(p, events);

    let passes = 0;
    while (passes < this.n) {
      this.cur = (this.cur + 1) % this.n;
      if (this.canPlay(this.cur)) return events;
      const drawn = [];
      if (this.variant !== BLOCK) {
        while (this.yard.length && !this.canPlay(this.cur)) {
          const t = this.yard.shift();
          drawn.push(t);
          this.hands[this.cur].push(t);
        }
      }
      const known = this.since[this.cur];
      for (let v = 0; v < 7; v++) known[v] = Math.min(UNKNOWN, known[v] + drawn.length);
      for (const v of this.ends) known[v] = 0;
      if (drawn.length) events.push({ type: 'draw', seat: this.cur, tiles: drawn });
      if (this.canPlay(this.cur)) return events;
      events.push({ type: 'pass', seat: this.cur });
      passes++;
    }
    return this._finish(-1, events);
  }

  pips(seat) {
    return this.hands[seat].reduce((s, t) => s + PIPS[t], 0);
  }

  _finish(out, events) {
    const pips = this.hands.map((_, s) => this.pips(s));
    const sum = pips.reduce((x, y) => x + y, 0);
    let w = out, pts = 0;
    if (this.table === TEAMS) {
      const team = [pips[0] + pips[2], pips[1] + pips[3]];
      if (out >= 0) pts = team[1 - (out % 2)];
      else if (team[0] !== team[1]) {
        const t = team[0] < team[1] ? 0 : 1;
        w = pips[t] <= pips[t + 2] ? t : t + 2;
        pts = Math.abs(team[0] - team[1]);
      }
    } else if (out >= 0) pts = sum;
    else {
      const low = Math.min(...pips);
      if (pips.filter((x) => x === low).length === 1) {
        w = pips.indexOf(low);
        pts = sum - 2 * low;
      }
    }
    if (this.variant === FIVES) pts = Math.floor((pts + 2) / 5) * 5;
    if (w >= 0) this.points[w] += pts;
    this.over = true;
    this.winner = w;
    this.blocked = out < 0;
    events.push({ type: 'end', winner: w, points: pts, blocked: this.blocked });
    return events;
  }

  /**
   * Everything `seat` may legally know, and nothing else. This is the only object that is
   * ever sent to the AI. Seats are relative: 0 is the viewer.
   */
  view(seat = this.cur) {
    const rel = (r) => (seat + r) % this.n;
    const four = (f, empty) => [0, 1, 2, 3].map((r) => (r < this.n ? f(rel(r)) : empty()));
    return {
      variant: this.variant,
      table: this.table,
      n: this.n,
      hand: [...this.hands[seat]],
      playedBy: four((s) => [...this.playedBy[s]], () => []),
      counts: four((s) => this.hands[s].length, () => 0),
      since: four((s) => [...this.since[s]], () => new Array(7).fill(UNKNOWN)),
      ends: [...this.ends],
      endDouble: [...this.endDouble],
      nPlayed: this.nPlayed,
      boneyard: this.yard.length,
      ...(this.cross && { cross: { ...this.cross, need: [...this.cross.need], bare: [...this.cross.bare] } }),
    };
  }
}
