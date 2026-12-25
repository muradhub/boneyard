// One round of dominoes. Same rules as domino/env.py; parity is tested against it.
import { TILES, PIPS, HAS, BLOCK, FIVES, TEAMS, SEATS, UNKNOWN, handSize } from './tiles.js';

export function shuffledDeck(random = Math.random) {
  const d = Array.from({ length: 28 }, (_, i) => i);
  for (let i = 27; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

/** Open pip count as used by Fives. A lone double counts once, not twice. */
export function endsSum(ends, endDouble, nPlayed) {
  if (nPlayed === 0) return 0;
  if (nPlayed === 1 && endDouble[0]) return ends[0] * 2;
  return ends[0] * (endDouble[0] ? 2 : 1) + ends[1] * (endDouble[1] ? 2 : 1);
}

export class Round {
  constructor({ variant, table, deck = shuffledDeck(), starter = 0 }) {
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
    return this.hands[seat].some((t) => this.fits(t, 0) || this.fits(t, 1));
  }

  /** Sides (0 left, 1 right) a tile may go on. */
  sides(tile) {
    if (this.nPlayed === 0) return [0];
    return [0, 1].filter((s) => this.fits(tile, s));
  }

  /** Current seat plays a tile. Returns the public events in order. */
  play(tile, side) {
    const p = this.cur, hand = this.hands[p], at = hand.indexOf(tile);
    if (this.over || at < 0 || !this.fits(tile, side)) throw new Error('illegal move');
    const [a, b] = TILES[tile];
    hand.splice(at, 1);
    this.playedBy[p].push(tile);
    if (this.nPlayed === 0) {
      this.ends = [a, b];
      this.endDouble = [a === b, a === b];
    } else {
      this.ends[side] = a === this.ends[side] ? b : a;
      this.endDouble[side] = a === b;
    }
    this.nPlayed++;
    const events = [{ type: 'play', seat: p, tile, side }];
    const s = endsSum(this.ends, this.endDouble, this.nPlayed);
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
      known[this.ends[0]] = known[this.ends[1]] = 0;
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
    };
  }
}
