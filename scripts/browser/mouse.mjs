// Plays with a real mouse on the canvas. node touch.mjs <web> [--here]
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const root = process.argv[2], here = process.argv.includes('--here');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => { const f = path.join(root, decodeURI(q.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' }); r.end(d); }); }).listen(0);
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu'] });
const p = await (await b.newContext({ viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1.25 })).newPage(), log = [];
p.on('console', (m) => ['error', 'warning'].includes(m.type()) && log.push(m.text().slice(0, 160))); p.on('pageerror', (e) => log.push(String(e.stack)));
await p.addInitScript(() => { localStorage.setItem('boneyard.setup', JSON.stringify({ table: '0', variant: '0', level: 'shark', target: '100' })); localStorage.setItem('boneyard.settings', JSON.stringify({ pace: '3' })); });
if (process.argv.includes('--broken')) await p.route('**/table-worker.js', (r) => r.abort());
await p.goto(`http://localhost:${srv.address().port}/?test${here ? '&here' : ''}`); await p.waitForTimeout(1500);
await p.click('.primary[type=submit]');
const turn = () => p.waitForFunction(() => document.querySelector('#keys button') || !document.querySelector('#result').hidden, null, { timeout: 15000 });
const cursor = () => p.evaluate(() => document.querySelector('#table').style.cursor);
const mine = () => p.evaluate(() => boneyard.match.round.hands[0].length), laid = () => p.evaluate(() => boneyard.match.round.nPlayed);
/** Sweeps over the hand until the cursor says a tile can be played. */
async function find() { for (let x = 330; x < 1210; x += 26) { await p.mouse.move(x, 770); await p.waitForTimeout(45); if (await cursor() === 'pointer') return x + 12; } return null; }
let clicks = 0, drags = 0;
for (let i = 0; i < 7; i++) {
  await turn(); if (await p.locator('#result').isVisible()) break; await p.waitForTimeout(350);
  const x = await find(), n = await laid(); if (x == null) { log.push(`no playable tile found under the mouse, turn ${i}`); break; }
  if (i % 2) { // drag it to one place after another until it is taken
    for (const to of [560, 980, 400, 1130, 700]) for (const y of [370, 250, 470]) {
      if (await laid() !== n) break;
      await p.mouse.move(x, 770); await p.waitForTimeout(120); await p.mouse.down(); for (let k = 1; k <= 8; k++) await p.mouse.move(x + (to - x) * k / 8, 770 + (y - 770) * k / 8); await p.waitForTimeout(60); await p.mouse.up(); await p.waitForTimeout(160);
    }
  } else await p.mouse.click(x, 770);
  await p.waitForTimeout(250);
  if (await laid() === n) { // it fits both ends: choose one
    if (i % 2) log.push(`drag not taken, turn ${i}`); await p.evaluate(() => document.querySelector('#keys button').click());
  } else i % 2 ? drags++ : clicks++;
}
await p.setViewportSize({ width: 1100, height: 700 }); await p.waitForTimeout(500); await p.screenshot({ path: `size${here ? 'H' : 'T'}.png` });
await p.click('#btn-settings'); await p.evaluate(() => { for (const v of ['ivory', 'evening', 'light']) document.querySelector(`#settings [value=${v}]`).click(); }); await p.waitForTimeout(500); await p.screenshot({ path: `set${here ? 'H' : 'T'}.png` });
console.log(here ? 'in page' : 'own thread', JSON.stringify({ clicks, drags, threaded: await p.evaluate(() => !boneyard.table.inner), music: await p.evaluate(() => localStorage.getItem('boneyard.settings')), log }));
await b.close(); srv.close();
