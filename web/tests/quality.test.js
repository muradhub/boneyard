import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Governor, ratios } from '../js/quality.js';

/** Plays `n` movements of 60 frames; `gap(level, i)` is the machine. Returns the level after each. */
const run = (gov, n, gap, count = 4) => Array.from({ length: n }, (_, m) => {
  for (let i = 0; i < 60; i++) gov.moved(gap(gov.level, i + m * 60));
  gov.rest(count);
  return gov.level;
});
const changes = (a) => a.filter((x, i) => i && x !== a[i - 1]).length;

test('ratios never go below one device pixel per CSS pixel', () => {
  assert.deepEqual(ratios(1), [1]);
  assert.deepEqual(ratios(1.25), [1.25, 1]);
  assert.deepEqual(ratios(3), [1.75, 1.5, 1.25]);
});

test('a fast machine stays sharp, a sleeping tab and one busy movement change nothing', () => {
  const gov = new Governor();
  assert.deepEqual(new Set(run(gov, 10, () => 16.7)), new Set([0]));
  run(gov, 1, () => 45);
  run(gov, 3, (_, i) => (i % 60 ? 16.7 : 4000));
  assert.equal(gov.level, 0);
});

test('a slow machine steps down and settles without pumping', () => {
  // Smooth only from level 2 on; every try at level 1 fails.
  const seen = run(new Governor(), 200, (level, i) => (level < 2 && i % (level + 2) === 0 ? 33 : 16.7));
  assert.equal(seen.at(-1), 2);
  assert.ok(changes(seen) <= 10, `${changes(seen)} changes`);
  assert.ok(changes(seen.slice(100)) <= 2);
});

test('when lower quality does not help (30 Hz), it goes back and stays', () => {
  const seen = run(new Governor(), 60, () => 33.3);
  assert.equal(seen.at(-1), 0);
  assert.equal(changes(seen), 2);
});

test('it climbs back once the machine is free again', () => {
  const gov = new Governor(3);
  assert.equal(run(gov, 20, () => 16.7).at(-1), 0);
});
