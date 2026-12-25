// Rules and bookkeeping invariants over thousands of random rounds in all 12 modes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Round, shuffledDeck } from '../js/engine.js';
import { TILES, SEATS } from '../js/tiles.js';
import { legalMask, unseenTiles } from '../js/encoder.js';
import { PolicyNet } from '../js/net.js';
import { club, rookie, lookahead, tileOdds, imagineDeal } from '../js/players.js';

const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const modes = [];
for (let table = 0; table < 4; table++) for (let variant = 0; variant < 3; variant++) modes.push({ table, variant });

test('random rounds keep tiles, points and legal moves consistent in all 12 modes', () => {
  const random = rng(7);
  for (const { table, variant } of modes) {
    for (let g = 0; g < 40; g++) {
      const r = new Round({ variant, table, deck: shuffledDeck(random), starter: g % SEATS[table] });
      let steps = 0;
      while (!r.over) {
        assert.ok(++steps < 3000, 'round must end');
        const v = r.view();
        const legal = legalMask(v);
        assert.ok(legal.some(Boolean), `seat ${r.cur} has no legal move (mode ${table}/${variant})`);
        assert.equal(v.hand.length, r.hands[r.cur].length);
        assert.equal(v.boneyard, r.yard.length);
        for (let s = 0; s < r.n; s++) assert.equal(v.counts[s], r.hands[(r.cur + s) % r.n].length);
        // A seat that has just drawn a fitting tile must play it at once, so its void flags are
        // true for everyone who gets to see them: check them from the other seats.
        for (let s = 1; s < r.n; s++) for (let p = 0; p < 7; p++) {
          const seat = (r.cur + s) % r.n;
          if (v.since[s][p] === 0) {
            assert.ok(!r.hands[seat].some((t) => TILES[t].includes(p)), 'known void must be real');
          }
        }
        const a = (random() < 0.5 ? club : rookie)(v, random);
        assert.ok(legal[a], 'club and rookie pick legal moves');
        r.play(a >> 1, a & 1);
        const all = [...r.hands.flat(), ...r.yard, ...r.playedBy.flat()];
        assert.equal(all.length, 28);
        assert.equal(new Set(all).size, 28, 'every tile is in exactly one place');
      }
      assert.ok(r.points.every((p) => p >= 0), 'points never negative');
      assert.ok(r.winner >= -1 && r.winner < r.n);
    }
  }
});

test('tile odds sum to one over the tiles still unseen, and deals keep counts and voids', () => {
  const random = rng(11);
  const bin = readFileSync(new URL('./fixtures/policy.bin', import.meta.url));
  const net = new PolicyNet(JSON.parse(readFileSync(new URL('./fixtures/policy.json', import.meta.url))),
    bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
  let deals = 0, breaks = 0;
  for (const { table, variant } of modes) {
    for (let g = 0; g < 25; g++) {
      const r = new Round({ variant, table, deck: shuffledDeck(random), starter: g % SEATS[table] });
      let steps = 0;
      while (!r.over && steps++ < 3000) {
        const v = r.view();
        const read = new Float32Array(112).map(() => (random() - 0.5) * 6);
        const odds = tileOdds(v, read);
        const unseen = unseenTiles(v);
        for (let t = 0; t < 28; t++) {
          if (!unseen[t]) continue;
          const sum = odds.reduce((x, row) => x + row[t], 0);
          assert.ok(Math.abs(sum - 1) < 1e-6, `odds for tile ${t} sum to ${sum}`);
        }
        if (v.nPlayed > 0 && random() < 0.2) {
          const owner = imagineDeal(v, odds, random);
          const count = [0, 0, 0, 0, 0];
          owner.forEach((o, t) => { if (unseen[t]) { assert.ok(o > 0, 'every unseen tile is placed'); count[o]++; } });
          assert.equal(count[4], v.boneyard, 'boneyard size kept');
          for (let c = 1; c < v.n; c++) assert.equal(count[c], v.counts[c], `seat ${c} size kept`);
          deals++;
          owner.forEach((o, t) => {
            if (o > 0 && o < 4 && o < v.n && TILES[t].some((s) => v.since[o][s] === 0)) breaks++;
          });
        }
        const a = club(v, random);
        r.play(a >> 1, a & 1);
      }
    }
  }
  assert.ok(deals > 100);
  assert.equal(breaks, 0, `${breaks} known voids broken in ${deals} deals`);

  // Lookahead, from whichever seat is to play, returns a legal move using only the view.
  for (let g = 0; g < 6; g++) {
    const r = new Round({ variant: g % 3, table: g % 4, deck: shuffledDeck(random), starter: 0 });
    let steps = 0;
    while (!r.over && steps++ < 3000) {
      const v = r.view();
      const { action, legal } = lookahead(net, v, { worlds: 4, budgetMs: 20, random });
      if (steps % 4 === 0) assert.ok(legal[action], 'lookahead picks a legal move');
      const a = steps % 4 === 0 ? action : club(v, random);
      r.play(a >> 1, a & 1);
    }
  }
});
