// The four-ended chain of Fives, which only the browser game has.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Round, endsSum, shuffledDeck } from '../js/engine.js';
import { encode, legalMask } from '../js/encoder.js';
import { armsOf, fitChain } from '../js/layout.js';
import { PolicyNet } from '../js/net.js';
import { club, consult, judge, lookahead, rookie } from '../js/players.js';
import { FIVES, TILES, endOf, moveOf, tileOf } from '../js/tiles.js';

const rng = (s) => () => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const at = (f) => new URL(`./fixtures/${f}`, import.meta.url);
const bin = readFileSync(at('policy.bin'));
const net = new PolicyNet(JSON.parse(readFileSync(at('policy.json'))),
  bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
const id = (a, b) => TILES.findIndex(([x, y]) => x === Math.min(a, b) && y === Math.max(a, b));
const [LEFT, RIGHT, UP, DOWN] = [0, 1, 2, 3];

/** Puts tiles down one after another, whoever holds them, and returns the round. */
function chainOf(...moves) {
  const r = new Round({ variant: FIVES, table: 0, cross: true });
  for (const [a, b, side = 0] of moves) {
    // Both hands stay full of everything else, so nobody ever has to draw.
    r.hands = [0, 1].map(() => [...TILES.keys()].filter((t) => !r.playedBy.flat().includes(t)));
    r.play(id(a, b), side);
  }
  return r;
}
const sum = (r) => endsSum(r.ends, r.endDouble, r.nPlayed, r.cross.bare);

test('the first double opens above and below once both its sides are taken', () => {
  let r = chainOf([5, 5]);
  assert.deepEqual([r.ends, sum(r)], [[5, 5], 10]);
  r = chainOf([5, 5], [5, 1, RIGHT]);
  assert.deepEqual([r.ends, sum(r)], [[5, 1], 11]);
  r = chainOf([5, 5], [5, 1, RIGHT], [5, 2, LEFT]);
  assert.deepEqual([r.ends, r.cross.bare, sum(r)], [[2, 1, 5, 5], [UP, DOWN], 3]);
  r = chainOf([5, 5], [5, 1, RIGHT], [5, 2, LEFT], [5, 3, DOWN]);
  assert.deepEqual([r.ends, r.cross.bare, sum(r)], [[2, 1, 5, 3], [UP], 6]);
  r = chainOf([5, 5], [5, 1, RIGHT], [5, 2, LEFT], [5, 3, DOWN], [3, 3, DOWN], [5, 4, UP]);
  assert.deepEqual([r.ends, sum(r)], [[2, 1, 4, 3], 13]);
});

test('a double played later opens too, and only the first one does', () => {
  let r = chainOf([2, 5], [5, 5, RIGHT]);
  assert.deepEqual([r.ends, sum(r)], [[2, 5], 12]);
  r = chainOf([2, 5], [5, 5, RIGHT], [2, 2, LEFT], [2, 6, LEFT]);
  assert.equal(r.ends.length, 2, 'the far side of the first double is still free');
  r = chainOf([2, 5], [5, 5, RIGHT], [2, 2, LEFT], [2, 6, LEFT], [5, 0, RIGHT]);
  assert.deepEqual([r.ends, r.cross.spinner], [[6, 0, 5, 5], id(5, 5)]);
});

test('without the rule nothing changes, and Draw and Block never have it', () => {
  const r = new Round({ variant: FIVES, table: 0 });
  assert.equal(r.view().cross, undefined);
  assert.match(readFileSync(new URL('../js/main.js', import.meta.url), 'utf8'), /cross: m\.variant === FIVES/);
});

test('moves are numbered both ways, and equal placements are offered once', () => {
  for (let t = 0; t < 28; t++) for (let s = 0; s < 4; s++) assert.deepEqual([tileOf(moveOf(t, s)), endOf(moveOf(t, s))], [t, s]);
  const r = chainOf([5, 5], [5, 1, RIGHT], [5, 2, LEFT]);
  r.hands[r.cur] = [id(5, 3), id(1, 2)];
  const legal = [...legalMask(r.view())].flatMap((x, i) => (x ? [i] : []));
  assert.deepEqual(legal, [moveOf(id(1, 2), LEFT), moveOf(id(1, 2), RIGHT), moveOf(id(5, 3), UP)]);
  assert.deepEqual(r.sides(id(5, 3)), [UP, DOWN]);
});

/** Random games up to a point where four ends are open. */
function* games(count) {
  for (let g = 0, found = 0; found < count; g++) {
    const random = rng(g), r = new Round({ variant: FIVES, table: g % 4, deck: shuffledDeck(random), starter: 0, cross: true });
    for (let k = 0; k < 5 + (g % 9) && !r.over; k++) {
      const a = club(r.view(), random);
      r.play(tileOf(a), endOf(a));
    }
    if (r.over || r.ends.length < 4) continue;
    found++;
    yield [r, random];
  }
}

test('with four ends no level can tell hidden tiles apart', () => {
  let picked = new Set();
  for (const [r, random] of games(48)) {
    const answers = () => {
      const v = r.view(), said = consult(net, v), logits = judge(net, v);
      return [rookie(v, rng(1)), club(v, rng(1)), said.action, [...said.probs], said.read, [...logits.logits], [...encode(v)],
        lookahead(net, v, { worlds: 3, budgetMs: 1e9, random: rng(1) }).action];
    };
    const before = structuredClone(r.view()), first = answers(), me = r.cur;
    const pool = [...r.yard, ...r.hands.flatMap((h, s) => (s === me ? [] : h))];
    const order = shuffledDeck(random).filter((i) => i < pool.length).map((i) => pool[i]);
    r.hands = r.hands.map((h, s) => (s === me ? h : order.splice(0, h.length)));
    r.yard = order;
    assert.deepEqual(r.view(), before);
    assert.deepEqual(answers(), first);
    for (const a of [first[0], first[1], first[2], first[7]]) {
      assert.ok(legalMask(before)[a], 'every level plays a legal move');
      picked.add(endOf(a));
    }
    const { probs, read } = consult(net, before);
    assert.ok(Math.abs(probs.reduce((p, q) => p + q, 0) - 1) < 1e-4);
    for (let t = 0; t < 28; t++) {
      const total = read.reduce((p, row) => p + row[t], 0);
      assert.ok(Math.abs(total - 1) < 1e-4 || total === 0);
    }
  }
  assert.deepEqual([...picked].sort(), [0, 1, 2, 3].slice(0, picked.size), 'moves on every kind of end came up');
  assert.ok(picked.size > 2);
});

test('a view shares nothing that a player could change', () => {
  const [[r]] = games(1), v = r.view();
  v.cross.bare.push(9);
  v.cross.need.push(9);
  v.ends[0] = 9;
  assert.ok(!r.cross.bare.includes(9) && !r.cross.need.includes(9) && r.ends[0] !== 9);
});

test('four arms: neighbours touch, others keep clear, and no hooked cross ever forms', () => {
  let folded = 0;
  for (let g = 1; g <= 240; g++) {
    const random = rng(g * 31), r = new Round({ variant: FIVES, table: g % 4, deck: shuffledDeck(random), starter: 0, cross: true });
    const chain = { first: null, left: [], right: [], up: [], down: [] };
    const [w, h] = [[16, 7], [9, 9], [12, 6], [8, 12]][g % 4];
    let limit;
    while (!r.over) {
      const can = r.hands[r.cur].flatMap((t) => r.sides(t).map((s) => [t, s]));
      const [t, side] = can[Math.floor(random() * can.length)];
      if (chain.first == null) chain.first = t;
      else chain[['left', 'right', 'up', 'down'][side]].push(t);
      if (chain.spinner == null && TILES[t][0] === TILES[t][1]) chain.spinner = t;
      r.play(t, side);
      const fit = fitChain(chain, w, h, limit);
      limit = fit.limit;
      if (chain.spinner == null) continue;
      assert.equal(chain.spinner, r.cross.spinner);
      const arms = armsOf(chain).map((tiles) => [chain.spinner, ...tiles]);
      assert.equal(fit.tiles.size, r.nPlayed);
      const next = new Set(arms.flatMap((arm) => arm.slice(1).map((x, i) => `${arm[i]} ${x}`)));
      const spots = [...fit.tiles];
      for (const [i, [t1, p]] of spots.entries()) for (const [t2, q] of spots.slice(0, i)) {
        const gap = Math.max(Math.abs(p.x - q.x) - (p.w + q.w) / 2, Math.abs(p.z - q.z) - (p.d + q.d) / 2);
        const joined = next.has(`${t1} ${t2}`) || next.has(`${t2} ${t1}`);
        assert.ok(joined ? Math.abs(gap - 0.04) < 0.01 : gap > 0.3, `game ${g}: ${TILES[t1]} and ${TILES[t2]}, gap ${gap}`);
      }
      const halves = (x) => {
        const { x: cx, z: cz, a } = fit.tiles.get(x), [p, q] = TILES[x];
        return [[p, cx - Math.cos(a) / 2, cz + Math.sin(a) / 2], [q, cx + Math.cos(a) / 2, cz - Math.sin(a) / 2]];
      };
      for (const pair of next) {
        const [x, y] = pair.split(' ').map(Number);
        assert.ok(halves(x).some(([v, a, b]) => halves(y).some(([u, c, d]) => u === v && Math.hypot(a - c, b - d) < 1.6)), `game ${g}: ${TILES[x]} does not match ${TILES[y]}`);
      }
      const [left, right, up, down] = fit.bends;
      folded += Boolean(left && right && up && down);
      assert.ok(!left || left !== right, 'left and right fold like a mirror image');
      assert.ok(!up || up !== down, 'so do up and down');
    }
  }
  assert.ok(folded > 0, 'chains with all four arms folded came up');
});
