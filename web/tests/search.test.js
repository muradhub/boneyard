import test from 'node:test';
import assert from 'node:assert/strict';
import { Round, shuffledDeck } from '../js/engine.js';
import { TILES, REWARD_SCALE, endOf, tileOf } from '../js/tiles.js';
import { legalMask } from '../js/encoder.js';
import { imagineDeal, lookahead, rookie } from '../js/players.js';

const rng = (seed) => () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const flatNet = {
  forward: () => ({ logits: new Float32Array(56), read: new Float32Array(112) }),
};

test('deals reserve seats for tiles that need them, even with misleading reads', () => {
  const tiles = [0, 1, 2].map((s) => TILES.findIndex(([a, b]) => a === s && b === s));
  const [a, b, c] = tiles;
  const since = Array.from({ length: 4 }, () => new Array(7).fill(28));
  since[1][1] = since[1][2] = since[2][0] = 0;
  const v = { n: 3, hand: [], playedBy: [[...TILES.keys()].filter((t) => !tiles.includes(t))],
    since, counts: [0, 1, 1, 0], boneyard: 1 };
  const odds = Array.from({ length: 4 }, () => new Array(28).fill(0.005));
  odds[3][a] = odds[0][b] = 0.99;
  for (const u of [0, 0.99]) {
    const owner = imagineDeal(v, odds, () => u);
    assert.equal(owner[a], 1);
    assert.deepEqual([owner[b], owner[c]].sort(), [2, 4]);
  }
});

test('every candidate in a world starts with the same imagined draw order', () => {
  const deck = [...TILES.keys()];
  const v = new Round({ table: 0, variant: 0, deck }).view();
  const play = Round.prototype.play;
  const yards = [];
  Round.prototype.play = function (...args) {
    if (this.nPlayed === 0) yards.push(this.yard.slice());
    return play.apply(this, args);
  };
  try {
    lookahead(flatNet, v, { worlds: 2, budgetMs: Infinity, random: rng(12) });
  } finally {
    Round.prototype.play = play;
  }
  assert.equal(yards.length, v.hand.length * 2);
  for (const [i, yard] of yards.entries()) assert.deepEqual(yard, yards[i - i % v.hand.length]);
  assert.notDeepEqual(yards[0], yards[v.hand.length]);
});

test('adaptive search ends after one world when the deal and continuations are forced', () => {
  const v = {
    variant: 0, table: 0, n: 2, hand: [22, 9, 21, 7],
    playedBy: [[27, 4, 19, 0, 3, 8, 11, 5, 16, 14, 6], [17, 24, 15, 18, 2, 1, 12, 25, 26, 13, 20, 23], [], []],
    counts: [4, 1, 0, 0], since: [[0, 6, 28, 28, 28, 0, 6], [0, 3, 28, 28, 28, 28, 0],
      new Array(7).fill(28), new Array(7).fill(28)],
    ends: [4, 6], endDouble: [false, false], nPlayed: 23, boneyard: 0,
  };
  const options = { worlds: 48, budgetMs: Infinity, random: rng(42) };
  const fixed = lookahead(flatNet, v, options);
  const adaptive = lookahead(flatNet, v, { ...options, adaptive: true });
  assert.equal(fixed.worlds, 48);
  assert.equal(adaptive.worlds, 1);
  assert.equal(adaptive.action, fixed.action);
  assert.equal(adaptive.action, 43);
  const solved = lookahead(flatNet, v, { ...options, solve: true });
  assert.equal(solved.action, 43);
  assert.ok(solved.nodes > 1);
});

test('solver skips uncertain deals and never consults actual hidden hands', () => {
  const v = new Round({ table: 0, variant: 0, deck: [...TILES.keys()] }).view();
  const options = { worlds: 2, budgetMs: Infinity };
  const old = lookahead(flatNet, v, { ...options, random: rng(3) });
  const next = lookahead(flatNet, v, { ...options, solve: true, random: rng(3) });
  assert.deepEqual(old, next);
});

test('a unique team allocation lets the partner go out, ambiguous ones use rollouts', () => {
  // Opponents hold 1-1 and 3-3, partner holds 2-2.
  const hidden = [7, 13, 18], hand = [1, 2];
  const played = [...TILES.keys()].filter(t => !hidden.includes(t) && !hand.includes(t));
  const since = Array.from({ length: 4 }, () => new Array(7).fill(28));
  for (let seat = 1; seat <= 3; seat++) {
    for (let pip = 1; pip <= 3; pip++) if (pip !== seat) since[seat][pip] = 0;
  }
  const v = {
    variant: 1, table: 3, n: 4, hand, counts: [2, 1, 1, 1], since,
    playedBy: [played.slice(0, 5), played.slice(5, 11), played.slice(11, 17), played.slice(17)],
    ends: [0, 0], endDouble: [false, false], nPlayed: 23, boneyard: 0,
  };
  const options = { solve: true, worlds: 3, budgetMs: Infinity, random: rng(18) };
  const best = lookahead(flatNet, v, options);
  assert.equal(best.action, 4);
  assert.ok(best.score > 0);
  since.forEach(row => row.fill(28));
  assert.equal(lookahead(flatNet, v, options).worlds, 3);
});

test('duel search matches exhaustive play including passes and Fives scoring', () => {
  const random = rng(719);
  let checked = 0;
  for (let i = 0; i < 1000 && checked < 30; i++) {
    const r = new Round({ table: 0, variant: i % 2 ? 0 : 2, deck: shuffledDeck(random) });
    while (!r.over) {
      const v = r.view(), mask = legalMask(v);
      if (v.nPlayed >= 22 && !v.boneyard && mask.indexOf(1, mask.indexOf(1) + 1) >= 0) break;
      const m = rookie(v, random);
      r.play(tileOf(m), endOf(m));
    }
    if (r.over) continue;
    const me = r.cur, margin = g => g.points[me] - g.points[1 - me];
    function scores(g) {
      const values = new Map();
      for (const t of g.hands[g.cur]) for (const side of g.sides(t)) {
        const h = Object.assign(Object.create(Round.prototype), structuredClone(g));
        h.play(t, side);
        const choose = h.cur === me ? Math.max : Math.min;
        values.set(t * 2 + side, h.over ? margin(h) : choose(...scores(h).values()));
      }
      return values;
    }
    const values = scores(r), best = Math.max(...values.values());
    const result = lookahead(flatNet, r.view(), { solve: true, budgetMs: Infinity });
    assert.equal(values.get(result.action), best);
    assert.equal(result.score, (best - margin(r)) / REWARD_SCALE[0]);
    checked++;
  }
  assert.equal(checked, 30);
});
