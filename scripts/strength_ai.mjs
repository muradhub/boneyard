// Strength of the browser's Master level in duplicate deals: every deal is played twice with the
// sides swapped. Master and its rival take alternate seats. Players see views only.
// Usage: node scripts/strength_ai.mjs [--rival net|club|<folder with other game code>] [--table 0]
//        [--deals 100] [--seed 1] [--player master|net] [--fives 2|4: only Fives, with that many ends]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Round, shuffledDeck } from '../web/js/engine.js';
import { FIVES, SEATS, endOf, tileOf } from '../web/js/tiles.js';
import { PolicyNet } from '../web/js/net.js';
import * as players from '../web/js/players.js';

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; };
const rival = arg('--rival', 'net'), table = +arg('--table', 0), deals = +arg('--deals', 100), seed = +arg('--seed', 1);
const player = arg('--player', 'master'), fives = +arg('--fives', 0);
const read = (f) => readFileSync(new URL(`../web/model/${f}`, import.meta.url));
const bin = read('policy.bin');
const net = new PolicyNet(JSON.parse(read('policy.json')), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));

const rng = (s) => () => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const master = (P) => (v, random) => P.lookahead(net, v, { ...P.MASTER, random }).action;
const RIVALS = { net: (v) => players.consult(net, v).action, club: players.club };
const sides = [player === 'net' ? RIVALS.net : master(players),
  RIVALS[rival] ?? master(await import(pathToFileURL(resolve(rival, 'players.js')).href))];

const ms = [0, 0], calls = [0, 0], pairs = [], t0 = performance.now();
for (let d = 0; d < deals; d++) {
  const deck = shuffledDeck(rng(seed * 100003 + d)), n = SEATS[table];
  let margin = 0;
  for (let swap = 0; swap < 2; swap++) {
    const r = new Round({ variant: fives ? FIVES : d % 3, table, deck, starter: d % n, cross: fives === 4 }), random = rng(seed * 400009 + d);
    while (!r.over) {
      const side = (r.cur + swap) % 2, t = performance.now();
      const a = sides[side](r.view(), random);
      ms[side] += performance.now() - t;
      calls[side]++;
      r.play(tileOf(a), endOf(a));
    }
    r.points.forEach((p, s) => { margin += (s + swap) % 2 ? -p / 2 : p / 2; });
  }
  pairs.push(margin);
}
const mean = pairs.reduce((a, b) => a + b, 0) / deals;
const se = Math.sqrt(pairs.reduce((a, x) => a + (x - mean) ** 2, 0) / (deals - 1) / deals);
console.log(JSON.stringify({
  player, rival, ...(fives && { fives }), table, deals, seed, margin: +mean.toFixed(3), se: +se.toFixed(3),
  won: pairs.filter((x) => x > 0).length, lost: pairs.filter((x) => x < 0).length,
  msPerMove: ms.map((x, i) => Math.round(x / calls[i])), minutes: +((performance.now() - t0) / 60000).toFixed(1),
}));
