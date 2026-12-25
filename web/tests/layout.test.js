import test from 'node:test';
import assert from 'node:assert/strict';
import { Round, shuffledDeck } from '../js/engine.js';
import { layoutChain } from '../js/layout.js';
import { TILES } from '../js/tiles.js';

const rng = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;

test('tiles never overlap and matching halves touch', () => {
  for (let g = 1; g < 1500; g++) {
    const random = rng(g * 7919);
    const r = new Round({ variant: g % 2, table: g % 4, deck: shuffledDeck(random), starter: 0 });
    const chain = { first: null, left: [], right: [] };
    const bias = [0.5, 0.02, 0.98][g % 3];
    while (!r.over) {
      const options = r.hands[r.cur].filter((t) => r.sides(t).length);
      const t = options[Math.floor(random() * options.length)], sides = r.sides(t);
      const side = sides.length > 1 ? +(random() < bias) : sides[0];
      if (chain.first == null) chain.first = t;
      else chain[side ? 'right' : 'left'].push(t);
      r.play(t, side);
    }
    const { tiles } = layoutChain(chain, 4 + (g % 11));
    const spots = [...tiles.values()];
    for (let i = 0; i < spots.length; i++) {
      for (let j = 0; j < i; j++) {
        const a = spots[i], b = spots[j];
        const clash = Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 0.01 &&
          Math.abs(a.z - b.z) < (a.d + b.d) / 2 - 0.01;
        assert.ok(!clash, `game ${g}: tiles ${i} and ${j} overlap`);
      }
    }
    const halves = (t) => {
      const { x, z, a } = tiles.get(t), [p, q] = TILES[t];
      return [[p, x - Math.cos(a) / 2, z + Math.sin(a) / 2], [q, x + Math.cos(a) / 2, z - Math.sin(a) / 2]];
    };
    const line = [...chain.left].reverse().concat(chain.first, chain.right);
    for (let i = 1; i < line.length; i++) {
      const near = halves(line[i - 1]).some(([v, x, z]) => halves(line[i]).some(([u, X, Z]) =>
        u === v && Math.hypot(X - x, Z - z) < 1.25));
      assert.ok(near, `game ${g}: ${TILES[line[i - 1]]} and ${TILES[line[i]]} do not meet`);
    }
  }
});
