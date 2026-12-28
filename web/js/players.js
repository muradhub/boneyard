// AI players. Every one of them is a function of a redacted view (see Round.view).
import { TILES, PIPS, HAS, FIVES, TEAMS, REWARD_SCALE, moveOf, tileOf, endOf } from './tiles.js';
import { Round, endsSum, extend } from './engine.js';
import { encode, legalMask, pointEnds, twin, unseenTiles } from './encoder.js';
import { softmaxLegal } from './net.js';

const argmax = (a, ok) => {
  let best = -1;
  for (let i = 0; i < a.length; i++) if (ok[i] && (best < 0 || a[i] > a[best])) best = i;
  return best;
};
const sample = (p, u) => {
  for (let i = 0; i < p.length; i++) if ((u -= p[i]) < 0 && p[i] > 0) return i;
  return argmax(p, p);
};

/** Sheds the heaviest tile and sometimes just plays anything. */
export function rookie(v, random = Math.random) {
  const legal = legalMask(v), score = new Float32Array(legal.length);
  const wild = random() < 0.35;
  for (let i = 0; i < score.length; i++) score[i] = (wild ? 0 : PIPS[tileOf(i)]) + random();
  return argmax(score, legal);
}

/** The heuristic club player from domino/bots.py. */
export function club(v, random = Math.random) {
  const legal = legalMask(v), score = new Float32Array(legal.length);
  const suits = Array.from({ length: 7 }, (_, s) => v.hand.filter((t) => HAS[s][t]).length);
  for (let i = 0; i < legal.length; i++) {
    if (!legal[i]) continue;
    const t = tileOf(i), dbl = TILES[t][0] === TILES[t][1], then = extend(v, t, endOf(i));
    const after = (s) => Math.min(3, suits[s] - (HAS[s][t] ? 1 : 0));
    const mobility = [...new Set(then.ends)].reduce((sum, s) => sum + after(s), 0);
    const stuck = (r) => {
      if (r >= v.n) return 0;
      const c = v.counts[r], miss = (s) => 1 - Math.min(v.since[r][s], c) / Math.max(1, c);
      return then.ends.reduce((p, s) => p * miss(s), 1);
    };
    const teams = v.table === TEAMS;
    const rivals = stuck(1) + (teams ? 0 : 0.5 * stuck(2)) + 0.5 * stuck(3);
    const sum = endsSum(then.ends, then.endDouble, then.nPlayed, then.cross?.bare);
    const pts = v.variant === FIVES && sum % 5 === 0 ? sum : 0;
    score[i] = 0.06 * PIPS[t] + 0.6 * dbl + 0.45 * mobility + 1.1 * rivals -
      (teams ? 0.8 * stuck(2) : 0) + 0.3 * pts + random() * 1e-3;
  }
  return argmax(score, legal);
}

/** Fives points for the ends a move leaves. */
const fivesPoints = (then) => {
  const sum = endsSum(then.ends, then.endDouble, then.nPlayed, then.cross?.bare);
  return sum % 5 ? 0 : sum;
};

/**
 * What the network makes of a view: a number per move, and its read. It trained with two ends. With
 * four, it is shown the end that takes most of the hand paired with each of the others in turn. That
 * shared end brings the answers to one scale, and points are counted over all the ends, not the pair.
 */
export function judge(net, v, x, wantRead = true) {
  if (v.ends.length < 3) return net.forward(encode(v, x), wantRead);
  x = encode(v, x);
  const sides = [...v.ends.keys()].filter((s) => twin(v, s) === s);
  const fits = new Map(sides.map((s) => [s, v.hand.filter((t) => HAS[v.ends[s]][t])]));
  const hub = sides.reduce((a, b) => (fits.get(b).length > fits.get(a).length ? b : a));
  let others = sides.filter((s) => s !== hub && (wantRead || fits.get(s).length));
  if (!others.length) others = [sides.find((s) => s !== hub) ?? hub];
  const logits = new Float32Array(112), read = new Float32Array(112);
  for (const other of others) {
    const pair = [hub, other], two = { ends: pair.map((s) => v.ends[s]), endDouble: pair.map((s) => v.endDouble[s]), nPlayed: v.nPlayed };
    pointEnds(x, two);
    const out = net.forward(x, wantRead);
    if (wantRead) for (let i = 0; i < 112; i++) read[i] += out.read[i] / others.length;
    const alike = twin(two, 1) === 0; // then the network names the first end only
    const says = (t, k) => out.logits[t * 2 + (alike ? 0 : k)] +
      (out.move[4] * (fivesPoints(extend(v, t, pair[k])) - fivesPoints(extend(two, t, k)))) / 24;
    const own = fits.get(hub).map((t) => says(t, 0));
    const level = own.length ? own.reduce((p, q) => p + q, 0) / own.length : 0;
    fits.get(hub).forEach((t, i) => { logits[moveOf(t, hub)] += (own[i] - level) / others.length; });
    if (other !== hub) for (const t of fits.get(other)) logits[moveOf(t, other)] = says(t, 1) - level;
  }
  return { logits, read };
}

/** The trained policy on its own. Also returns move odds and its read of hidden tiles. */
export function consult(net, v) {
  const legal = legalMask(v);
  const { logits, read } = judge(net, v);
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

/** Cache the total weight of all legal completions for each remaining capacity vector.
 *  A deal has weight proportional to the product of its tile-owner odds. */
function dealer(v, odds) {
  const unseen = unseenTiles(v);
  const tiles = [];
  for (let t = 0; t < 28; t++) if (unseen[t]) tiles.push(t);
  const room = [v.counts[1], v.counts[2], v.counts[3], v.boneyard];
  const stride = [1, 1, 1, 1];
  for (let c = 1; c < 4; c++) stride[c] = stride[c - 1] * (room[c - 1] + 1);
  const size = stride[3] * (room[3] + 1);
  const mass = new Float64Array(size).fill(-1);
  const paths = new Uint8Array(size);
  const weights = tiles.map((t) => room.map((_, c) => voided(v, c, t) ? 0 : odds[c][t] + 1e-6));
  mass[0] = 1;
  paths[0] = 1;
  function completions(k, state) {
    if (mass[state] >= 0) return mass[state];
    let sum = 0;
    for (let c = 0; c < 4; c++) {
      const w = weights[k][c];
      if (!room[c] || !w) continue;
      room[c]--;
      const next = state - stride[c];
      sum += w * completions(k + 1, next);
      paths[state] = Math.min(2, paths[state] + paths[next]);
      room[c]++;
    }
    return mass[state] = sum;
  }
  if (room.reduce((a, b) => a + b, 0) !== tiles.length || !completions(0, size - 1)) {
    throw new Error('Public hand counts and voids leave no feasible deal');
  }
  function sampleDeal(random) {
    const owner = new Array(28).fill(-1), left = room.slice();
    let state = size - 1;
    for (let k = 0; k < tiles.length; k++) {
      let u = random() * mass[state], pick = -1;
      for (let c = 0; c < 4; c++) {
        if (!left[c] || !weights[k][c]) continue;
        const w = weights[k][c] * mass[state - stride[c]];
        if (w <= 0) continue;
        pick = c;
        if ((u -= w) < 0) break;
      }
      owner[tiles[k]] = pick + 1;
      left[pick]--;
      state -= stride[pick];
    }
    return owner;
  }
  return { sampleDeal, unique: paths[size - 1] === 1 };
}

/** Deals the unseen tiles at random, following the network's read and every known void. */
export function imagineDeal(v, odds, random = Math.random) {
  return dealer(v, odds).sampleDeal(random);
}

function imaginedRound(v, owner, yard) {
  const r = Object.create(Round.prototype);
  Object.assign(r, {
    variant: v.variant, table: v.table, n: v.n, cur: 0, nPlayed: v.nPlayed,
    cross: v.cross && { ...v.cross }, // extend() replaces what is inside, never changes it
    hands: Array.from({ length: v.n }, (_, s) => (s === 0 ? [...v.hand] : [])),
    playedBy: v.playedBy.slice(0, v.n).map((x) => [...x]),
    since: v.since.slice(0, v.n).map((x) => [...x]),
    ends: [...v.ends], endDouble: [...v.endDouble],
    points: new Array(v.n).fill(0), over: false, winner: -1, blocked: false, yard: yard.slice(),
  });
  for (let t = 0; t < 28; t++) {
    if (owner[t] > 0 && owner[t] < 4) r.hands[owner[t]].push(t);
  }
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

/** How the strongest level searches: up to this many imagined deals, fewer once the choice is clear. */
export const MASTER = { worlds: 1536, budgetMs: 1200, adaptive: true, solve: true };

// Only enter with a single feasible allocation and an empty stock. The root
// seat is zero, so even seats maximize in both duels and team games.
function solveEnding(root, preferred, deadline) {
  let nodes = 0, action = preferred;
  function visit(r, alpha, beta) {
    if (++nodes > 30000 || (nodes % 64 === 0 && performance.now() >= deadline)) return NaN;
    if (r.over) return payoff(r);
    const max = r.cur % 2 === 0;
    let best = max ? -Infinity : Infinity;
    const legal = legalMask(r.view());
    // Search the policy choice first to retain it on ties.
    for (let i = r === root ? -1 : 0; i < legal.length; i++) {
      if ((i >= 0 && !legal[i]) || (r === root && i === preferred)) continue;
      const m = i < 0 ? preferred : i;
      const child = Object.assign(Object.create(Round.prototype), r);
      for (const key of ['hands', 'since', 'playedBy']) child[key] = r[key].map(row => row.slice());
      child.points = r.points.slice();
      child.play(tileOf(m), endOf(m));
      const score = visit(child, alpha, beta);
      if (!Number.isFinite(score)) return NaN;
      if (max ? score > best : score < best) {
        best = score;
        if (r === root) action = m;
      }
      if (max) alpha = Math.max(alpha, best);
      else beta = Math.min(beta, best);
      if (alpha >= beta) break;
    }
    return best;
  }
  const score = visit(root, -Infinity, Infinity);
  return Number.isFinite(score) ? { action, score, nodes } : null;
}

/**
 * Lookahead: imagine plausible deals, play every candidate move out with the policy, keep
 * the best average. Never uses the real hidden tiles; it is not given them. With `adaptive`,
 * moves that have fallen clearly behind are dropped and the time goes to the close ones.
 */
export function lookahead(net, v, {
  worlds = 48, budgetMs = 1200, prior = 0.15, random = Math.random, adaptive = false, solve = false,
} = {}) {
  const t0 = performance.now();
  const base = consult(net, v);
  let moves = [];
  const size = base.legal.length;
  for (let i = 0; i < size; i++) if (base.legal[i]) moves.push(i);
  if (moves.length < 2 || worlds < 1) return { ...base, worlds: 0 };
  const { sampleDeal, unique } = dealer(v, base.read), x = new Float32Array(286);
  if (solve && unique && !v.boneyard && (v.n === 2 || v.table === TEAMS) && v.nPlayed >= 16 && budgetMs > 0) {
    const root = imaginedRound(v, sampleDeal(() => 0.5), []);
    const result = solveEnding(root, base.action, t0 + budgetMs / 2);
    if (result) return { ...base, ...result, worlds: 1 };
  }
  const total = new Float64Array(size), value = new Float64Array(size), q = new Float64Array(size);
  const squaredGap = adaptive ? new Float64Array(size * size) : null;
  const bias = Float64Array.from(base.probs, (p) => prior * Math.max(-10, Math.log(p + 1e-9)) / 3);
  let best = base.action;
  let done = 0;
  while (done < worlds && (done === 0 || performance.now() - t0 < budgetMs)) {
    const owner = sampleDeal(random), yard = [];
    let exact = adaptive && unique && v.boneyard <= 1;
    for (let t = 0; t < 28; t++) if (owner[t] === 4) yard.push(t);
    for (let i = yard.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [yard[i], yard[j]] = [yard[j], yard[i]];
    }
    // Reuse the same hidden draw order for every move in this world.
    for (const m of moves) {
      const r = imaginedRound(v, owner, yard);
      let act = m;
      for (;;) {
        r.play(tileOf(act), endOf(act));
        if (r.over) break;
        const w = r.view(), legal = legalMask(w);
        const only = legal.indexOf(1);
        if (legal.indexOf(1, only + 1) < 0) {
          act = only;
        } else {
          exact = false;
          act = sample(softmaxLegal(judge(net, w, x, false).logits, legal), random());
        }
      }
      value[m] = payoff(r);
      total[m] += value[m];
    }
    done++;
    best = moves[0];
    for (const m of moves) {
      q[m] = total[m] / done + bias[m];
      if (q[m] > q[best]) best = m;
    }
    if (exact) break;
    if (!adaptive) continue;
    for (let i = 0; i < moves.length; i++) for (let j = i + 1; j < moves.length; j++) {
      const a = moves[i], b = moves[j];
      squaredGap[a * size + b] += (value[a] - value[b]) ** 2;
    }
    if (done >= 32 && done % 16 === 0) {
      moves = moves.filter((m) => {
        if (m === best) return true;
        const sum = total[best] - total[m];
        const sq = squaredGap[Math.min(best, m) * size + Math.max(best, m)];
        // Paired standard error with a variance floor for rare outcomes.
        const se = Math.sqrt(Math.max(0.04, (sq - sum * sum / done) / (done - 1)) / done);
        return q[best] - q[m] <= 0.04 + 3 * se;
      });
      if (moves.length === 1) break;
    }
  }
  return { ...base, action: best, worlds: done };
}
