// Strength of "master" (lookahead with a fixed number of worlds) in duplicate 1v1 deals: each deal is
// played twice with the seats swapped. Players see views only. The rival is the plain network, or
// lookahead with --rival worlds.
// Usage: node scripts/strength_ai.mjs [--js <js dir>] [--worlds 250] [--rival 0] [--deals 100] [--seed 1]
import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; };
const jsDir = resolve(arg('--js', join(root, 'web/js')));
const worlds = +arg('--worlds', 250), rival = +arg('--rival', 0), deals = +arg('--deals', 100), seed0 = +arg('--seed', 1);

const M = {};
for (const f of ['engine.js', 'players.js', 'net.js']) Object.assign(M, await import(pathToFileURL(join(jsDir, f)).href));
const meta = JSON.parse(readFileSync(join(root, 'web/model/policy.json')));
const bin = readFileSync(join(root, 'web/model/policy.bin'));
const net = new M.PolicyNet(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));

const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Master points minus rival points for one game in which the master sits in seat `seat`. */
function game(variant, deck, seat, random) {
  const r = new M.Round({ variant, table: 0, deck, starter: 0 });
  for (let steps = 0; !r.over && steps < 3000; steps++) {
    const v = r.view();
    const n = r.cur === seat ? worlds : rival;
    const a = n ? M.lookahead(net, v, { worlds: n, budgetMs: Infinity, random }).action : M.consult(net, v).action;
    r.play(a >> 1, a & 1);
  }
  return r.points[seat] - r.points[1 - seat];
}

const t0 = performance.now();
const pair = [];
for (let d = 0; d < deals; d++) {
  const random = rng(seed0 * 100003 + d), variant = d % 3;
  const deck = M.shuffledDeck(random);
  const a = game(variant, deck, 0, random), b = game(variant, deck, 1, random);
  pair.push((a + b) / 2); // master margin, averaged over both seats (each game already is master minus rival)
}
const mean = pair.reduce((x, y) => x + y, 0) / deals;
const sd = Math.sqrt(pair.reduce((x, y) => x + (y - mean) ** 2, 0) / (deals - 1));
const wins = pair.filter((x) => x > 0).length, losses = pair.filter((x) => x < 0).length;
console.log(`worlds ${worlds} against ${rival || 'plain network'}, deals ${deals}: mean margin per deal ${mean.toFixed(2)} +- ${(sd / Math.sqrt(deals)).toFixed(2)} (1 s.e.), ` +
  `deals won ${wins} lost ${losses} tied ${deals - wins - losses}, ${((performance.now() - t0) / 60000).toFixed(1)} min`);
