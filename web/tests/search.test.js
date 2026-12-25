import test from 'node:test';
import assert from 'node:assert/strict';
import { Round } from '../js/engine.js';
import { TILES } from '../js/tiles.js';
import { imagineDeal, lookahead } from '../js/players.js';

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
});
