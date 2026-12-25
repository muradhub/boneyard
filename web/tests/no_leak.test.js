// GUARD: the AI never sees hidden tiles. Do not edit or weaken this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Round, shuffledDeck } from '../js/engine.js';
import { PolicyNet } from '../js/net.js';
import { club, consult, lookahead, rookie } from '../js/players.js';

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

/** Redeals every tile the viewer cannot see, keeping hand sizes. */
function shuffleHidden(r, random) {
  const me = r.cur, pool = [...r.yard];
  r.hands.forEach((h, s) => s !== me && pool.push(...h));
  const order = shuffledDeck(random).filter((i) => i < pool.length).map((i) => pool[i]);
  r.hands = r.hands.map((h, s) => (s === me ? h : order.splice(0, h.length)));
  r.yard = order;
}

test('views and every AI level ignore hidden tiles', () => {
  for (let g = 0; g < 60; g++) {
    const random = rng(g);
    const r = new Round({ variant: g % 3, table: g % 4, deck: shuffledDeck(random), starter: 0 });
    for (let k = 0; k < g % 7 && !r.over; k++) {
      const a = club(r.view(), random);
      r.play(a >> 1, a & 1);
    }
    if (r.over) continue;
    const before = structuredClone(r.view());
    const answers = () => [
      rookie(r.view(), rng(1)), club(r.view(), rng(1)), consult(net, r.view()).action,
      lookahead(net, r.view(), { worlds: 3, budgetMs: 1e9, random: rng(1) }).action,
    ];
    const first = answers();
    shuffleHidden(r, random);
    assert.deepEqual(r.view(), before);
    assert.deepEqual(answers(), first);
  }
});

test('a view carries no field beyond the public list', () => {
  const r = new Round({ variant: 0, table: 2, starter: 1 });
  assert.deepEqual(Object.keys(r.view()).sort(), ['boneyard', 'counts', 'endDouble', 'ends', 'hand',
    'n', 'nPlayed', 'playedBy', 'since', 'table', 'variant']);
  assert.equal(typeof r.view().boneyard, 'number');
  assert.ok(r.view().counts.every((c) => typeof c === 'number'));
});

test('the worker is given views only', () => {
  const src = readFileSync(new URL('../js/ai-worker.js', import.meta.url), 'utf8');
  assert.match(src, /data: \{ id, level, view \}/);
  assert.doesNotMatch(src, /\.hands|\.yard/);
});
