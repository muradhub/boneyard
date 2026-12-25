// Screenshots of the game in Chrome. Needs `npm i playwright` somewhere on NODE_PATH's reach.
// node scripts/shots.mjs web shots [desk,four,phone]
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const root = process.argv[2], out = process.argv[3];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => { const f = path.join(root, decodeURI(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' }); r.end(d); }); }).listen(0);
const url = `http://localhost:${srv.address().port}/?test`;
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu'] });
const errs = [];
async function run(name, viewport, { setup = {}, settings = {}, moves = 5, read = false, mobile = false } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, hasTouch: mobile });
  const p = await ctx.newPage();
  p.on('console', (m) => m.type() === 'error' && errs.push(`${name}: ${m.text()}`)); p.on('pageerror', (e) => errs.push(`${name}: ${e.stack}`));
  await p.addInitScript(([a, b]) => { localStorage.setItem('boneyard.setup', JSON.stringify(a)); localStorage.setItem('boneyard.settings', JSON.stringify(b)); }, [setup, { pace: '3', ...settings }]);
  await p.goto(url); await p.waitForTimeout(5200);
  await p.screenshot({ path: `${out}/${name}-menu.png` });
  await p.click('.primary[type=submit]'); 
  if (read) await p.click('#btn-read');
  for (let i = 0; i < moves; i++) {
    const ok = await p.waitForFunction(() => document.querySelector('#keys button') || !document.querySelector('#result').hidden, null, { timeout: 20000 }).catch(() => null);
    if (!ok) { errs.push(`${name}: stuck at move ${i}`); break; }
    if (await p.locator('#result').isVisible()) break;
    if (i === moves - 1) { await p.waitForTimeout(500); break; }
    await p.evaluate(() => document.querySelector('#keys button').click());
    await p.waitForTimeout(120);
  }
  await p.screenshot({ path: `${out}/${name}-game.png` });
  await ctx.close();
}
const jobs = { 
  desk: () => run('desk', { width: 1440, height: 810 }, { setup: { table: '0', variant: '0' }, moves: 5 }),
  four: () => run('four', { width: 1440, height: 810 }, { setup: { table: '2', variant: '1' }, settings: { time: 'evening', tiles: 'ivory' }, moves: 5, read: true }),
  phone: () => run('phone', { width: 390, height: 844 }, { setup: { table: '2', variant: '1' }, moves: 5, mobile: true }),
};
const pick = process.argv[4]?.split(',') ?? Object.keys(jobs);
await Promise.all(pick.map((k) => jobs[k]()));
console.log(errs.length ? errs.join('\n') : 'no console errors');
await browser.close(); srv.close();
