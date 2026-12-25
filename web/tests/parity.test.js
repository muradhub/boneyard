// The browser engine, encoder and network must agree with the Python ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Round } from '../js/engine.js';
import { encode, legalMask } from '../js/encoder.js';
import { PolicyNet } from '../js/net.js';

const at = (f) => new URL(`./fixtures/${f}`, import.meta.url);
const games = JSON.parse(readFileSync(at('games.json')));
const bin = readFileSync(at('policy.bin'));
const net = new PolicyNet(JSON.parse(readFileSync(at('policy.json'))),
  bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));

test('recorded Python games replay identically', () => {
  for (const g of games) {
    const r = new Round(g);
    for (const s of g.steps) {
      assert.equal(r.cur, s.seat);
      const v = r.view();
      const legal = [...legalMask(v)].flatMap((x, i) => (x ? [i] : []));
      assert.deepEqual(legal, s.legal);
      const x = encode(v);
      for (let i = 0; i < x.length; i++) {
        assert.ok(Math.abs(x[i] - (s.obs[i] ?? 0)) < 1e-4, `feature ${i}: ${x[i]} vs ${s.obs[i] ?? 0}`);
      }
      const { logits, read } = net.forward(x);
      s.logits.forEach((y, i) => assert.ok(Math.abs(y - logits[i]) < 5e-3));
      s.read.forEach((y, i) => assert.ok(Math.abs(y - read[i]) < 5e-3));
      r.play(s.action >> 1, s.action & 1);
    }
    assert.ok(r.over);
    assert.equal(r.winner, g.winner);
    assert.deepEqual(r.points, g.points.slice(0, r.n));
  }
});

test('the plain JavaScript layers agree with the WebAssembly kernel', () => {
  const plain = new PolicyNet(JSON.parse(readFileSync(at('policy.json'))),
    bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
  assert.ok(net.kernel, 'this Node version should run the kernel');
  plain.kernel = null;
  for (const s of games[0].steps) {
    const x = Float32Array.from({ length: 286 }, (_, i) => s.obs[i] ?? 0);
    const a = net.forward(x), b = plain.forward(x);
    a.logits.forEach((y, i) => assert.ok(Math.abs(y - b.logits[i]) < 1e-4));
    a.read.forEach((y, i) => assert.ok(Math.abs(y - b.read[i]) < 1e-4));
  }
});
