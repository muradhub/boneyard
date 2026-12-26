// Where each tile of the chain lies. Units: a tile is 2 long and 1 wide.
// With two ends, the right arm runs right and folds towards the viewer, the left arm folds away.
// With four, opposite arms always fold to the same side, like a mirror image. Two arms then turn
// clockwise and two against it at most, so the chain can never form a hooked cross.
import { TILES } from './tiles.js';

const GAP = 0.04, ROW = 2.9;
const angle = (dx, dz) => Math.atan2(-dz, dx);

/**
 * Puts one more tile on an arm; returns [the arm after it, what place() made of the spot]. Rows run
 * between lo and hi. An arm steps outwards (out: 1 towards the viewer, -1 away) by `reach` from one
 * row to the next.
 */
function advance(arm, tile, place) {
  const s = { ...arm, last: { ...arm.last } };
  const [a, b] = TILES[tile], double = a === b, len = double ? 1 : 2;
  let turn = null;
  if (!double) {
    if (s.dx !== 0) {
      if (s.dx * s.x + len > (s.dx > 0 ? s.hi : -s.lo)) turn = { dx: 0, dz: s.out };
    } else {
      const axis = s.last.double ? s.last.z : s.z + s.dz * 0.5;
      if (Math.abs(axis - s.row) >= s.reach) {
        turn = { dx: s.fold ?? (s.x > (s.lo + s.hi) / 2 ? -1 : 1), dz: 0, row: axis };
        s.fold = null;
        s.reach = ROW;
      }
    }
  }
  let cx, cz;
  if (turn) {
    const { dx, dz } = turn;
    if (s.last.double) {
      cx = s.last.x + dx * (2 + GAP);
      cz = s.last.z + dz * (2 + GAP);
    } else {
      const ex = s.x + s.dx * (0.5 + GAP), ez = s.z + s.dz * (0.5 + GAP);
      cx = ex + dx * 0.5;
      cz = ez + dz * 0.5;
    }
    s.bend ??= s.dx * dz - s.dz * dx; // which way the arm turns first: 1 clockwise, -1 against it
    Object.assign(s, { dx, dz, row: turn.row ?? s.row });
  } else {
    cx = s.x + s.dx * (len / 2 + GAP);
    cz = s.z + s.dz * (len / 2 + GAP);
  }
  const along = angle(s.dx, s.dz);
  const flip = a === s.value ? 0 : Math.PI;
  const horizontal = (s.dx !== 0) !== double;
  const spot = place(tile, cx, cz, double ? along + Math.PI / 2 : along + flip,
    horizontal ? 2 : 1, horizontal ? 1 : 2);
  s.value = a === s.value ? b : a;
  s.x = cx + (s.dx * len) / 2;
  s.z = cz + (s.dz * len) / 2;
  s.last = { double, x: cx, z: cz };
  return [s, spot];
}
const spotOf = (t, x, z, a, w, d) => ({ x, z, a, w, d });

/**
 * chain: { first, left: [tile], right: [tile] }, arms listed outwards from the first tile.
 * limit: half-width at which an arm folds. Returns { tiles: Map(tile -> {x, z, a}), box, ends }.
 */
export function layoutChain(chain, limit) {
  const tiles = new Map();
  const box = { x0: 0, x1: 0, z0: 0, z1: 0 };
  const put = (tile, x, z, a, w, d) => {
    const spot = { x, z, a, w, d };
    tiles.set(tile, spot);
    box.x0 = Math.min(box.x0, x - w / 2);
    box.x1 = Math.max(box.x1, x + w / 2);
    box.z0 = Math.min(box.z0, z - d / 2);
    box.z1 = Math.max(box.z1, z + d / 2);
    return spot;
  };
  if (chain.first == null) return { tiles, box, next: () => null };

  const [fa, fb] = TILES[chain.first];
  const fd = fa === fb;
  put(chain.first, 0, 0, fd ? Math.PI / 2 : 0, fd ? 1 : 2, fd ? 2 : 1);
  const half = fd ? 0.5 : 1;
  const arm = (sign, value) => ({
    dx: sign, dz: 0, row: 0, reach: ROW, out: sign, lo: -limit, hi: limit, value,
    x: sign * half, z: 0, // middle of the open edge
    last: { double: fd, x: 0, z: 0 },
  });

  const arms = [arm(-1, fa), arm(1, fb)];
  chain.left.forEach((t) => { [arms[0]] = advance(arms[0], t, put); });
  chain.right.forEach((t) => { [arms[1]] = advance(arms[1], t, put); });
  // Where a further tile would land on either side, for previews.
  const next = (tile, side) => advance(arms[side], tile, spotOf)[1];
  return { tiles, box, next };
}

// ---------------------------------------------------------------- four ends
// Where an arm may fold: distance from the middle at which left and right leave their row, and at which
// up and down leave their column. Far enough never to fold is always among them, and always fits.
const ROWS = [3.5, 5, 7, 9, 11, 13, 16, 99], COLUMNS = [3, 5, 7.5, 10, 99], INNER = 1.5;
const CLEAR = 0.4; // space kept between tiles that are not neighbours in the chain

/** The arms of a chain with a spinner, outwards from it: left, right, up, down. */
export function armsOf({ first, left, right, up = [], down = [], spinner }) {
  const line = [...left].reverse().concat(first, right), at = line.indexOf(spinner);
  return [line.slice(0, at).reverse(), line.slice(at + 1), up, down];
}

const near = (p, q) => Math.abs(p.x - q.x) < (p.w + q.w) / 2 + CLEAR && Math.abs(p.z - q.z) < (p.d + q.d) / 2 + CLEAR;
const apart = (some, others) => some.every((p) => others.every((q) => !near(p, q)));
const MIDDLE = { x: 0, z: 0, a: Math.PI / 2, w: 1, d: 2 }; // the spinner lies across, as every double

/** Lays one arm along a plan. more: where a further tile would lie. */
function layArm(side, tiles, value, { fold, row, column }) {
  const sign = side % 2 ? 1 : -1;
  let s = {
    value, last: { double: true, x: 0, z: 0 }, row: 0, x: 0, z: 0, dx: 0, dz: 0,
    ...(side < 2
      ? { dx: sign, x: sign * 0.5, out: fold, reach: ROW, lo: side ? INNER : -row, hi: side ? row : -INNER }
      : { dz: sign, z: sign, out: sign, reach: column, lo: -row, hi: row, fold }),
  };
  const spots = [], box = [0, 0, 0, 0];
  for (const t of tiles) {
    let spot;
    [s, spot] = advance(s, t, spotOf);
    spots.push(spot);
    box[0] = Math.min(box[0], spot.x - spot.w / 2);
    box[1] = Math.max(box[1], spot.x + spot.w / 2);
    box[2] = Math.min(box[2], spot.z - spot.d / 2);
    box[3] = Math.max(box[3], spot.z + spot.d / 2);
  }
  const more = advance(s, TILES.findIndex(([a, b]) => a !== b && (a === s.value || b === s.value)), spotOf)[1];
  return { plan: { fold, row, column }, spots, box, more, all: [...spots, more], end: s };
}

/** Every way an arm may fold without running into itself. */
function waysToLay(side, tiles, value) {
  const ways = new Map();
  for (const fold of [1, -1]) for (const column of side < 2 ? [0] : COLUMNS) for (const row of ROWS) {
    const way = layArm(side, tiles, value, { fold, row, column });
    const key = [fold, ...way.all.map((p) => `${p.x.toFixed(1)},${p.z.toFixed(1)}`)].join();
    if (!ways.has(key) && way.all.every((p, i) => (i === 0 || !near(p, MIDDLE)) && apart([p], way.all.slice(i + 2)))) ways.set(key, way);
  }
  return [...ways.values()];
}

/** Finds the way to lay four arms that shows them largest without any two tiles meeting. */
function fitCross(chain, width, height, current, maxScale) {
  const value = TILES[chain.spinner][0], arms = armsOf(chain);
  const ways = arms.map((tiles, side) => waysToLay(side, tiles, value));
  const open = arms[0].length > 0 && arms[1].length > 0; // before that, nothing goes above or below
  const boxOf = (four) => ({
    x0: Math.min(-0.5, ...four.map((w) => w.box[0])), x1: Math.max(0.5, ...four.map((w) => w.box[1])),
    z0: Math.min(-1, ...four.map((w) => w.box[2])), z1: Math.max(1, ...four.map((w) => w.box[3])),
  });
  const score = ({ x0, x1, z0, z1 }) => Math.min(maxScale, width / (x1 - x0 + 2.4), height / (z1 - z0 + 1.6));
  const free = (four) => {
    const taken = four.map((w, side) => (open || side < 2 ? w.all : []));
    return taken.every((some, i) => taken.every((others, j) => j <= i || apart(some, others)));
  };

  let best = null, top = 0;
  if (current) {
    // Stay with the present way unless another shows the chain a good deal larger.
    const four = arms.map((tiles, side) => layArm(side, tiles, value, current[side]));
    if (free(four)) [best, top] = [four, score(boxOf(four)) * 1.3];
  }
  for (const l of ways[0]) for (const r of ways[1]) {
    if (l.plan.fold !== r.plan.fold || score(boxOf([l, r])) <= top + 1e-6) continue;
    for (const u of ways[2]) {
      if (score(boxOf([l, r, u])) <= top + 1e-6) continue;
      for (const d of ways[3]) {
        if (u.plan.fold !== d.plan.fold) continue;
        const four = [l, r, u, d], s = score(boxOf(four));
        if (s > top + 1e-6 && free(four)) [best, top] = [four, s];
      }
    }
  }
  const tiles = new Map([[chain.spinner, MIDDLE]]), box = boxOf(best);
  arms.forEach((list, side) => list.forEach((t, i) => tiles.set(t, best[side].spots[i])));
  return {
    tiles, box, scale: score(box), limit: best.map((w) => w.plan), bends: best.map((w) => w.end.bend ?? 0),
    next: (tile, side) => advance(best[side].end, tile, spotOf)[1],
  };
}

/** Picks the fold width that shows the chain largest, avoiding needless re-flows. */
export function fitChain(chain, width, height, current, maxScale = 1) {
  if (chain.spinner != null) return fitCross(chain, width, height, Array.isArray(current) ? current : null, maxScale);
  const score = (limit) => {
    const { box } = layoutChain(chain, limit);
    // Leave room for one more tile on each side.
    return Math.min(maxScale, width / (box.x1 - box.x0 + 2.4), height / (box.z1 - box.z0 + 1.6));
  };
  let best = current ?? 7, top = score(best) * (current ? 1.18 : 1);
  for (let l = 4; l <= 16; l++) {
    const s = score(l);
    if (s > top + 1e-6) [best, top] = [l, s];
  }
  return { limit: best, scale: score(best), ...layoutChain(chain, best) };
}
