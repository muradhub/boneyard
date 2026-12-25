// AI players. Every one of them is a function of a redacted view (see Round.view).
import { TILES, PIPS, HAS, FIVES, TEAMS, REWARD_SCALE } from './tiles.js';
import { Round, endsSum } from './engine.js';
import { encode, legalMask, unseenTiles } from './encoder.js';
import { softmaxLegal } from './net.js';

const argmax = (a, ok) => {
  let best = -1;
  for (let i = 0; i < a.length; i++) if (ok[i] && (best < 0 || a[i] > a[best])) best = i;
  return best;
};
const sample = (p, random) => {
  let u = random();
  for (let i = 0; i < p.length; i++) if ((u -= p[i]) < 0 && p[i] > 0) return i;
  return argmax(p, p);
};

/** Sheds the heaviest tile and sometimes just plays anything. */
export function rookie(v, random = Math.random) {
  const legal = legalMask(v), score = new Float32Array(56);
  const wild = random() < 0.35;
  for (let i = 0; i < 56; i++) score[i] = (wild ? 0 : PIPS[i >> 1]) + random();
  return argmax(score, legal);
}

/** The heuristic club player from domino/bots.py. */
export function club(v, random = Math.random) {
  const legal = legalMask(v), score = new Float32Array(56);
  const suits = Array.from({ length: 7 }, (_, s) => v.hand.filter((t) => HAS[s][t]).length);
  for (let i = 0; i < 56; i++) {
    if (!legal[i]) continue;
    const t = i >> 1, side = i & 1, [a, b] = TILES[t], dbl = a === b, first = v.nPlayed === 0;
    const now = first ? b : a === v.ends[side] ? b : a;
    const other = first ? a : v.ends[1 - side];
    const after = (s) => Math.min(3, suits[s] - (HAS[s][t] ? 1 : 0));
    const mobility = after(now) + (now !== other ? after(other) : 0);
    const stuck = (r) => {
      if (r >= v.n) return 0;
      const c = v.counts[r], miss = (s) => 1 - Math.min(v.since[r][s], c) / Math.max(1, c);
      return miss(now) * miss(other);
    };
    const teams = v.table === TEAMS;
    const rivals = stuck(1) + (teams ? 0 : 0.5 * stuck(2)) + 0.5 * stuck(3);
    const ends = side === 0 ? [now, other] : [other, now];
    const dd = side === 0 ? [dbl, v.endDouble[1]] : [v.endDouble[0], dbl];
    const sum = first ? a + b : endsSum(ends, dd, v.nPlayed + 1);
    const pts = v.variant === FIVES && sum % 5 === 0 ? sum : 0;
    score[i] = 0.06 * PIPS[t] + 0.6 * dbl + 0.45 * mobility + 1.1 * rivals -
      (teams ? 0.8 * stuck(2) : 0) + 0.3 * pts + random() * 1e-3;
  }
  return argmax(score, legal);
}

/** The trained policy on its own. Also returns move odds and its read of hidden tiles. */
export function consult(net, v) {
  const legal = legalMask(v);
  const { logits, read } = net.forward(encode(v));
  const probs = softmaxLegal(logits, legal);
  return { action: argmax(logits, legal), probs, legal, read: tileOdds(v, read) };
}

/** odds[r][tile]: chance that relative seat r + 1 (or the boneyard, r = 3) ends up with it. */
export function tileOdds(v, read) {
  const unseen = unseenTiles(v), odds = Array.from({ length: 4 }, () => new Array(28).fill(0));
  for (let t = 0; t < 28; t++) {
    if (!unseen[t]) continue;
    const can = [0, 1, 2, 3].map((c) => (c < 3 ? c + 1 < v.n && v.counts[c + 1] > 0 : v.boneyard > 0));
    let top = -Infinity, sum = 0;
    for (let c = 0; c < 4; c++) if (can[c]) top = Math.max(top, read[t * 4 + c]);
    for (let c = 0; c < 4; c++) if (can[c]) sum += odds[c][t] = Math.exp(read[t * 4 + c] - top);
    for (let c = 0; c < 4; c++) odds[c][t] /= sum;
  }
  return odds;
}

const voided = (v, c, t) => c < 3 && TILES[t].some((s) => v.since[c + 1][s] === 0);

/** One greedy deal of the unseen tiles, following the network's read. Values: 1-3 seat, 4 boneyard. */
function dealOnce(v, odds, random) {
  const [a0, unseen] = [new Array(28).fill(-1), unseenTiles(v)];
  const room = [v.counts[1], v.counts[2], v.counts[3], v.boneyard];
  const tiles = [];
  for (let t = 0; t < 28; t++) {
    if (!unseen[t]) continue;
    let free = 0;
    for (let c = 0; c < 4; c++) if (room[c] > 0 && !voided(v, c, t)) free++;
    tiles.push([free + random() * 0.5, t]);
  }
  tiles.sort((x, y) => x[0] - y[0]);
  for (const [, t] of tiles) {
    let best = -1, top = -Infinity;
    for (let c = 0; c < 4; c++) {
      if (room[c] <= 0) continue;
      const g = -Math.log(-Math.log(Math.max(random(), 1e-9)));
      const s = Math.log(odds[c][t] + 1e-6) + g - (voided(v, c, t) ? 50 : 0);
      if (s > top) [top, best] = [s, c];
    }
    a0[t] = best + 1;
    room[best]--;
  }
  return a0;
}

/** Deals the unseen tiles at random, following the network's read and every known void. A greedy
 *  deal can run out of seats that are not void for a tile, so it is retried (cheap) until none breaks. */
export function imagineDeal(v, odds, random = Math.random) {
  let best = null, worst = Infinity;
  for (let k = 0; k < 4 && worst > 0; k++) {
    const a = dealOnce(v, odds, random);
    let breaks = 0;
    a.forEach((c, t) => { if (c > 0 && c < 4 && voided(v, c - 1, t)) breaks++; });
    if (breaks < worst) [best, worst] = [a, breaks];
  }
  return best;
}

function imaginedRound(v, owner, random) {
  const r = Object.create(Round.prototype);
  const yard = [];
  Object.assign(r, {
    variant: v.variant, table: v.table, n: v.n, cur: 0, nPlayed: v.nPlayed,
    hands: Array.from({ length: v.n }, (_, s) => (s === 0 ? [...v.hand] : [])),
    playedBy: v.playedBy.slice(0, v.n).map((x) => [...x]),
    since: v.since.slice(0, v.n).map((x) => [...x]),
    ends: [...v.ends], endDouble: [...v.endDouble],
    points: new Array(v.n).fill(0), over: false, winner: -1, blocked: false,
  });
  for (let t = 0; t < 28; t++) {
    if (owner[t] === 4) yard.push(t);
    else if (owner[t] > 0) r.hands[owner[t]].push(t);
  }
  for (let i = yard.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [yard[i], yard[j]] = [yard[j], yard[i]];
  }
  r.yard = yard;
  return r;
}

/** Zero-sum value of the points scored so far, for seat 0. */
function payoff(r) {
  const p = r.points, k = REWARD_SCALE[r.table];
  if (r.table === TEAMS) return (p[0] + p[2] - p[1] - p[3]) / k;
  let rest = 0;
  for (let s = 1; s < r.n; s++) rest += p[s];
  return (p[0] - rest / (r.n - 1)) / k;
}

/**
 * Lookahead: imagine plausible deals, play every candidate move out with the policy, keep
 * the best average. Never uses the real hidden tiles; it is not given them.
 */
export function lookahead(net, v, { worlds = 48, budgetMs = 1200, prior = 0.15, random = Math.random } = {}) {
  const base = consult(net, v);
  const moves = [];
  for (let i = 0; i < 56; i++) if (base.legal[i]) moves.push(i);
  if (moves.length < 2) return { ...base, worlds: 0 };
  const total = new Float64Array(56), x = new Float32Array(286), t0 = performance.now();
  let done = 0;
  for (; done < worlds && (done < 4 || performance.now() - t0 < budgetMs); done++) {
    const owner = imagineDeal(v, base.read, random);
    for (const m of moves) {
      const r = imaginedRound(v, owner, random);
      let act = m;
      for (;;) {
        r.play(act >> 1, act & 1);
        if (r.over) break;
        const w = r.view(), legal = legalMask(w);
        const only = legal.indexOf(1);
        act = legal.indexOf(1, only + 1) < 0
          ? only
          : sample(softmaxLegal(net.forward(encode(w, x), false).logits, legal), random);
      }
      total[m] += payoff(r);
    }
  }
  const q = new Float64Array(56);
  for (const m of moves) {
    q[m] = total[m] / done + (prior * Math.max(-10, Math.log(base.probs[m] + 1e-9))) / 3;
  }
  return { ...base, action: argmax(q, base.legal), worlds: done };
}
