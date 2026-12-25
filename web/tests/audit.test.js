// AUDIT: every mode, mid-round, with the hidden tiles redealt. Complements no_leak.test.js
// (GUARD, not edited), which covers only mixed modes and not the encoder or the read panel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Round, shuffledDeck } from '../js/engine.js';
import { encode, legalMask } from '../js/encoder.js';
import { PolicyNet } from '../js/net.js';
import { club, consult, rookie } from '../js/players.js';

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

/** Redeals the tiles the mover cannot see (rival hands and boneyard), keeping every size. */
function redeal(r, random) {
  const me = r.cur, pool = [...r.yard];
  r.hands.forEach((h, s) => s !== me && pool.push(...h));
  const order = shuffledDeck(random).slice(0, pool.length).map((i) => pool[i]);
  r.hands = r.hands.map((h, s) => (s === me ? h : order.splice(0, h.length)));
  r.yard = order;
}

const answers = (r) => {
  const v = r.view();
  const read = consult(net, v);
  return {
    legal: legalMask(v).join(''),
    x: [...encode(v)].join(','),
    rookie: rookie(v, rng(5)),
    club: club(v, rng(5)),
    action: read.action,
    probs: [...read.probs].join(','),
    odds: JSON.stringify(read.read),
  };
};

test('all twelve modes: views, encodings and every AI answer ignore hidden tiles', () => {
  for (let mode = 0; mode < 12; mode++) {
    for (let g = 0; g < 4; g++) {
      const random = rng(100 * mode + g);
      const r = new Round({ variant: Math.floor(mode / 4), table: mode % 4, deck: shuffledDeck(random), starter: g % 2 });
      for (let k = 0; k < 3 * g && !r.over; k++) {
        const a = club(r.view(), random);
        r.play(a >> 1, a & 1);
      }
      if (r.over) continue;
      const before = structuredClone(r.view()), first = answers(r);
      redeal(r, random);
      assert.deepEqual(r.view(), before, `mode ${mode}: view depends on hidden tiles`);
      assert.deepEqual(answers(r), first, `mode ${mode}: an AI answer depends on hidden tiles`);
    }
  }
});

test('the read panel odds depend on the view alone', () => {
  const r = new Round({ variant: 2, table: 2, deck: shuffledDeck(rng(9)), starter: 0 });
  const read = consult(net, r.view()).read;
  const before = JSON.stringify(read);
  redeal(r, rng(10));
  assert.equal(JSON.stringify(consult(net, r.view()).read), before);
});
