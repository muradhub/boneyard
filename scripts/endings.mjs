// Paired reachable duel endings, with the shipped Master on the other side.
import { readFileSync } from 'node:fs';
import { Round, shuffledDeck } from '../web/js/engine.js';
import { DRAW, FIVES, DUEL, endOf, tileOf } from '../web/js/tiles.js';
import { legalMask } from '../web/js/encoder.js';
import { PolicyNet } from '../web/js/net.js';
import { MASTER, lookahead, rookie } from '../web/js/players.js';

const read = f => readFileSync(new URL('../web/model/' + f, import.meta.url));
const bin = read('policy.bin');
const net = new PolicyNet(JSON.parse(read('policy.json')), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
function rng(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}
const count = Number(process.argv[2] ?? 100), seed = Number(process.argv[3] ?? 42);
// With a prefix budget, count every round. Both players use identical seeded
// search until solving becomes possible, so this prefix only needs playing once.
const prefix = Number(process.argv[4] ?? 0);
const random = rng(seed);
const results = [];
let attempts = 0;
while (results.length < count) {
  const r = new Round({ table: DUEL, variant: attempts++ % 2 ? DRAW : FIVES, deck: shuffledDeck(random) });
  while (!r.over) {
    const v = r.view(), mask = legalMask(v);
    const choice = mask.indexOf(1, mask.indexOf(1) + 1) >= 0;
    if (!v.boneyard && v.nPlayed >= (prefix ? 16 : 20) && choice) break;
    const m = !prefix ? rookie(v, random) : !choice ? mask.indexOf(1) :
      lookahead(net, v, { ...MASTER, solve: false, worlds: prefix, random: rng(seed + attempts * 31 + v.nPlayed) }).action;
    r.play(tileOf(m), endOf(m));
  }
  if (r.over && !prefix) continue;
  const margins = [0, 0];
  for (const swap of [0, 1]) {
    const game = Object.assign(Object.create(Round.prototype), structuredClone(r));
    while (!game.over) {
      const v = game.view(), mask = legalMask(v);
      let m = mask.indexOf(1);
      if (mask.indexOf(1, m + 1) >= 0) {
        const opts = { ...MASTER, solve: game.cur === swap, random: rng(seed + attempts * 31 + game.nPlayed) };
        m = lookahead(net, v, opts).action;
      }
      game.play(tileOf(m), endOf(m));
    }
    margins[swap] = game.points[swap] - game.points[1 - swap];
  }
  results.push((margins[0] + margins[1]) / 2);
  if (results.length % 25 === 0 || results.length === count) {
    const n = results.length, mean = results.reduce((a,b) => a+b,0) / n;
    const se = Math.sqrt(results.reduce((s,x) => s+(x-mean)**2,0)/n/(n-1));
    console.log(JSON.stringify({n, seed, prefix, attempts, mean, se, wins: results.filter(x=>x>0).length, losses: results.filter(x=>x<0).length}));
  }
}
