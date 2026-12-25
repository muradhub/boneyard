// How smooth is the game? node perf.mjs <web folder> [--size 1536x864] [--dpr 1.25] [--time noon] [--table 0]
//   [--mobile] [--cpu 1] [--shot out.png] [--quick]
// Default size and scaling are this laptop's browser window. One run at a time (lock folder), about 35 s.
// Prints JSON: frame pacing in each phase (from requestAnimationFrame), page script time per frame,
// GPU time per frame (timer query, if the driver has it) and `sync`: ms per frame for 60 frames rendered
// back to back and waited for, the best number for comparing two versions.
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2), root = argv[0];
const arg = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
const [width, height] = arg('--size', '1536x864').split('x').map(Number);
const dpr = +arg('--dpr', 1.25), mobile = argv.includes('--mobile'), cpu = +arg('--cpu', 1), quick = argv.includes('--quick');

const lock = path.join(path.dirname(fileURLToPath(import.meta.url)), 'chrome.lock');
for (;;) {
  try { fs.mkdirSync(lock); break; } catch {
    try { if (Date.now() - fs.statSync(lock).mtimeMs > 240e3) fs.rmdirSync(lock); } catch { /* just released */ }
    await new Promise((r) => setTimeout(r, 1500));
  }
}
const unlock = () => { try { fs.rmdirSync(lock); } catch { /* gone */ } };
process.on('exit', unlock);
process.on('SIGINT', () => process.exit(1));

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => {
  const f = path.join(root, decodeURI(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' }); r.end(d); });
}).listen(0);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu'] });
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, hasTouch: mobile });
  const p = await ctx.newPage();
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text())); p.on('pageerror', (e) => errors.push(String(e.stack)));
  if (cpu > 1) await (await ctx.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: cpu });
  await p.addInitScript(([setup, settings]) => {
    localStorage.setItem('boneyard.setup', JSON.stringify(setup));
    localStorage.setItem('boneyard.settings', JSON.stringify(settings));
    let s = 12345; // same deals every time
    Math.random = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    // Pacing: gaps between frames, and the time the page's own frame callbacks take.
    const P = (window.PERF = { on: null, data: {} }), raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => raf((now) => { const t = performance.now(); f(now); if (P.on) P.data[P.on].script += performance.now() - t; });
    let last = 0;
    const tick = (now) => { if (P.on) P.data[P.on].gaps.push(now - last); last = now; raf(tick); };
    raf(tick);
    P.start = (n) => { P.data[n] ??= { gaps: [], script: 0, long: 0 }; last = performance.now(); P.on = n; };
    P.stop = () => { P.on = null; };
    try { new PerformanceObserver((l) => { if (P.on) P.data[P.on].long += l.getEntries().length; }).observe({ type: 'longtask' }); } catch { /* old */ }
  }, [{ table: arg('--table', '0'), variant: '0', level: 'shark' }, { pace: '1', sound: 'off', time: arg('--time', 'noon'), tiles: arg('--tiles', 'ebony') }]);
  await p.goto(`http://localhost:${srv.address().port}/?test${argv.includes('--here') ? '&here' : ''}`);
  await p.waitForFunction(() => window.boneyard?.table);
  await p.evaluate(() => PERF.start('load')); await p.waitForTimeout(2500);
  await p.evaluate(() => PERF.start('menu')); await p.waitForTimeout(quick ? 1500 : 4000);
  await p.evaluate(() => PERF.start('deal')); await p.click('.primary[type=submit]'); await p.waitForTimeout(2600);
  for (let i = 0; i < (quick ? 3 : 6); i++) {
    await p.evaluate(() => PERF.start('play'));
    const ok = await p.waitForFunction(() => document.querySelector('#keys button') || !document.querySelector('#result').hidden, null, { timeout: 15000 }).catch(() => null);
    if (!ok || await p.locator('#result').isVisible()) break;
    if (i === 2) { // waiting for the player: nothing moves
      await p.evaluate(() => PERF.stop()); await p.waitForTimeout(700);
      await p.evaluate(() => PERF.start('idle')); await p.waitForTimeout(2500);
      await p.evaluate(() => PERF.start('play'));
    }
    await p.evaluate(() => document.querySelector('#keys button').click());
    await p.waitForTimeout(350);
  }
  await p.evaluate(() => PERF.stop());
  if (arg('--shot')) await p.screenshot({ path: arg('--shot') });
  const out = await p.evaluate(async () => {
    const table = boneyard.table.inner ?? boneyard.table, r = table.renderer, gl = r.getContext(), px = new Uint8Array(4);
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const res = { gpu: dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL), canvas: `${r.domElement.width}x${r.domElement.height}` };
    r.setAnimationLoop(null);
    await new Promise((f) => setTimeout(f, 200));
    const force = () => { if (!r.shadowMap.autoUpdate) r.shadowMap.needsUpdate = true; r.render(table.scene, table.camera); };
    const wait = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const batch = (f, n) => { wait(); const t = performance.now(); for (let i = 0; i < n; i++) f(); wait(); return (performance.now() - t) / n; };
    const median = (a) => a.sort((x, y) => x - y)[a.length >> 1];
    batch(force, 30);
    res.syncMoving = +median([1, 2, 3, 4, 5].map(() => batch(force, 60))).toFixed(2); // shadows redrawn, as in animations
    res.syncStill = +median([1, 2, 3].map(() => batch(() => r.render(table.scene, table.camera), 60))).toFixed(2);
    r.info.autoReset = false; r.info.reset(); force();
    res.calls = r.info.render.calls; res.triangles = r.info.render.triangles; res.programs = r.info.programs.length; res.textures = r.info.memory.textures;
    res.phases = Object.fromEntries(Object.entries(PERF.data).map(([k, { gaps, script, long }]) => {
      const g = gaps.slice(1).sort((a, b) => a - b), n = g.length || 1, sum = g.reduce((a, b) => a + b, 0);
      return [k, { fps: +(1000 * n / sum).toFixed(1), p50: +(g[n >> 1] ?? 0).toFixed(1), p95: +(g[Math.floor(n * 0.95)] ?? 0).toFixed(1), worst: +(g[n - 1] ?? 0).toFixed(0),
        late: `${(100 * g.filter((x) => x > 20).length / n).toFixed(0)}%`, script: +(script / n).toFixed(2), longTasks: long }];
    }));
    return res;
  });
  out.errors = errors;
  console.log(JSON.stringify(out, null, 1).replace(/\n\s{3,}/g, ' '));
} finally { await browser.close(); srv.close(); unlock(); }
process.exit(0);
