// View -> network features. Mirrors domino/obs.py; checked by web/tests/parity.test.js.
import { TILES, PIPS, HAS, FIVES, moveOf } from './tiles.js';
import { endsSum } from './engine.js';

export const OBS_DIM = 286;

/** The first side on which a tile does exactly the same as on side s. */
export function twin(v, s) {
  const bare = (k) => Boolean(v.cross?.bare.includes(k));
  return v.ends.findIndex((x, k) => x === v.ends[s] &&
    (v.variant !== FIVES || (v.endDouble[k] === v.endDouble[s] && bare(k) === bare(s))));
}

/** A flag per move (see moveOf): 56, or 112 with four ends. Interchangeable placements are listed
 *  once, on the lower side. */
export function legalMask(v) {
  const m = new Uint8Array(v.ends.length > 2 ? 112 : 56);
  const sides = v.nPlayed ? [...v.ends.keys()].filter((s) => twin(v, s) === s) : [0];
  for (const t of v.hand) for (const s of sides) if (!v.nPlayed || HAS[v.ends[s]][t]) m[moveOf(t, s)] = 1;
  return m;
}

/** 28 flags: tiles that are neither in the viewer's hand nor on the table. */
export function unseenTiles(v) {
  const u = new Uint8Array(28).fill(1);
  for (const t of v.hand) u[t] = 0;
  for (const seat of v.playedBy) for (const t of seat) u[t] = 0;
  return u;
}

const ENDS = 168;
/** Writes the first two ends of `at` into the features. */
export function pointEnds(x, { ends, endDouble }) {
  x.fill(0, ENDS, ENDS + 16);
  for (let s = 0; s < 2; s++) {
    if (ends[s] < 7) x[ENDS + 7 * s + ends[s]] = 1;
    x[ENDS + 14 + s] = endDouble[s] ? 1 : 0;
  }
}

export function encode(v, x = new Float32Array(OBS_DIM)) {
  x.fill(0);
  let o = 0;
  const unseen = unseenTiles(v);
  let pips = 0;
  const own = new Float32Array(7), rest = new Float32Array(7);
  for (const t of v.hand) {
    x[t] = 1;
    pips += PIPS[t];
    const [a, b] = TILES[t];
    own[a]++;
    if (a !== b) own[b]++;
  }
  o += 28;
  for (let r = 0; r < 4; r++, o += 28) for (const t of v.playedBy[r]) x[o + t] = 1;
  for (let t = 0; t < 28; t++) {
    if (!unseen[t]) continue;
    x[o + t] = 1;
    const [a, b] = TILES[t];
    rest[a]++;
    if (a !== b) rest[b]++;
  }
  o += 28;
  const empty = v.nPlayed === 0;
  pointEnds(x, v);
  o = ENDS + 16;
  x[o++] = empty ? 1 : 0;
  const sum = endsSum(v.ends, v.endDouble, v.nPlayed, v.cross?.bare);
  if (!empty) x[o + (sum % 5)] = 1;
  o += 5;
  x[o++] = sum / 24;
  for (let r = 0; r < 4; r++) x[o++] = v.counts[r] / 7;
  for (let r = 0; r < 4; r++) for (let k = 1; k <= 3; k++) x[o++] = v.counts[r] === k ? 1 : 0;
  for (let r = 0; r < 4; r++) {
    const c = v.counts[r];
    for (let s = 0; s < 7; s++) x[o++] = Math.min(v.since[r][s], c) / Math.max(1, c);
  }
  for (let r = 0; r < 4; r++) {
    for (let s = 0; s < 7; s++) x[o++] = r < v.n && v.since[r][s] === 0 ? 1 : 0;
  }
  x[o++] = v.boneyard / 14;
  for (let s = 0; s < 7; s++) x[o++] = own[s] / 7;
  for (let s = 0; s < 7; s++) x[o++] = rest[s] / 7;
  x[o++] = pips / 42;
  x[o + v.variant] = 1;
  o += 3;
  x[o + v.table] = 1;
  return x;
}
