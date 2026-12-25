// Where each tile of the chain lies. Units: a tile is 2 long and 1 wide.
// The right arm runs right and folds towards the viewer, the left arm folds away.
import { TILES } from './tiles.js';

const GAP = 0.04, ROW = 2.9;
const angle = (dx, dz) => Math.atan2(-dz, dx);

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
    dx: sign, dz: 0, row: 0, side: sign, value,
    x: sign * half, z: 0, // middle of the open edge
    last: { double: fd, x: 0, z: 0 },
  });
  const advance = (arm0, tile, place) => {
    const s = { ...arm0, last: { ...arm0.last } };
    const [a, b] = TILES[tile], double = a === b, len = double ? 1 : 2;
    const fold = s.side; // +1 folds towards the viewer, -1 away
    let turn = null;
    if (!double) {
      if (s.dx !== 0) {
        if (s.dx * s.x + len > limit) turn = { dx: 0, dz: fold };
      } else {
        const axis = s.last.double ? s.last.z : s.z + s.dz * 0.5;
        if (Math.abs(axis - s.row) >= ROW) turn = { dx: s.x > 0 ? -1 : 1, dz: 0, row: axis };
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
  };

  const arms = [arm(-1, fa), arm(1, fb)];
  chain.left.forEach((t) => { [arms[0]] = advance(arms[0], t, put); });
  chain.right.forEach((t) => { [arms[1]] = advance(arms[1], t, put); });
  // Where a further tile would land on either side, for previews.
  const next = (tile, side) => advance(arms[side], tile, (t, x, z, a, w, d) => ({ x, z, a, w, d }))[1];
  return { tiles, box, next };
}

/** Picks the fold width that shows the chain largest, avoiding needless re-flows. */
export function fitChain(chain, width, height, current, maxScale = 1) {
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
