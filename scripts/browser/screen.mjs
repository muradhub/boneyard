// What reaches the screen while tiles move, in a visible, maximised Chrome window.
// node real.mjs <web folder> [--level master] [--table 0] [--turns 4] [--tag name] [--graphics auto]
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const argv = process.argv.slice(2), root = argv[0];
const arg = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
const lock = 'chrome.lock';
for (;;) { try { fs.mkdirSync(lock); break; } catch { await new Promise((r) => setTimeout(r, 1000)); } }
const unlock = () => { try { fs.rmdirSync(lock); } catch { /* gone */ } };
process.on('exit', unlock);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const srv = http.createServer((q, r) => {
  const f = path.join(root, decodeURI(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' }); r.end(d); });
}).listen(0);
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--start-maximized', '--disable-component-update', '--disable-background-networking', '--safebrowsing-disable-auto-update', '--disable-features=OptimizationHints,OptimizationGuideModelDownloading'], ignoreDefaultArgs: ['--enable-automation'] });
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: null });
  const p = await ctx.newPage(), cdp = await browser.newBrowserCDPSession();
  p.on('pageerror', (e) => errors.push(String(e.stack))); p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await p.addInitScript(([setup, settings]) => {
    localStorage.setItem('boneyard.setup', JSON.stringify(setup));
    localStorage.setItem('boneyard.settings', JSON.stringify(settings));
    let s = 12345;
    Math.random = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const raf = requestAnimationFrame.bind(window);
    let was = false;
    window.GAPS = []; let last = 0;
    const tick = (now) => {
      const t = window.boneyard?.table, on = Boolean(t && (t.busy ?? t.tiles?.some((m) => m.userData.move)));
      if (on !== was) performance.mark(on ? 'move:on' : 'move:off');
      if (on && was) GAPS.push(now - last);
      was = on; last = now; raf(tick);
    };
    raf(tick);
  }, [{ table: arg('--table', '0'), variant: '0', level: arg('--level', 'master') }, { pace: '1', sound: 'on', time: 'noon', tiles: 'ebony', graphics: arg('--graphics', 'auto') }]);
  await p.goto(`http://localhost:${srv.address().port}/?test${argv.includes('--here') ? '&here' : ''}`);
  await p.waitForFunction(() => window.boneyard?.table);
  await p.waitForTimeout(2500);
  const events = [];
  cdp.on('Tracing.dataCollected', (e) => events.push(...e.value));
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['cc', 'benchmark', 'viz', 'gpu', 'toplevel', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink.user_timing', '__metadata'] } });
  await p.click('.primary[type=submit]');
  await p.evaluate(() => performance.mark('phase:deal')); await p.waitForTimeout(2400);
  await p.evaluate(() => performance.mark('phase:play'));
  for (let i = 0; i < +arg('--turns', 4); i++) {
    const ok = await p.waitForFunction(() => document.querySelector('#keys button') || !document.querySelector('#result').hidden, null, { timeout: 20000 }).catch(() => null);
    if (!ok || await p.locator('#result').isVisible()) break;
    await p.waitForTimeout(500);
    await p.evaluate(() => document.querySelector('#keys button').click());
    await p.waitForTimeout(300);
  }
  await p.waitForTimeout(1500);
  const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r)); await cdp.send('Tracing.end'); await done;
  const info = await p.evaluate(() => ({ size: `${innerWidth}x${innerHeight}@${devicePixelRatio}`, gaps: GAPS, level: localStorage.getItem('boneyard.level') }));
  fs.writeFileSync(`real_${arg('--tag', 'x')}.json`, JSON.stringify(events));
  // ---- read the trace
  const page = events.find((e) => e.name === 'phase:deal').pid;
  const names = new Map(events.filter((e) => e.name === 'thread_name').map((e) => [`${e.pid}.${e.tid}`, e.args.name]));
  const procs = new Map(events.filter((e) => e.name === 'process_name').map((e) => [e.pid, e.args.name]));
  const play = events.find((e) => e.name === 'phase:play').ts;
  const marks = events.filter((e) => e.pid === page && /^move:/.test(e.name)).sort((a, b) => a.ts - b.ts);
  const spans = []; let on = null;
  for (const m of marks) { if (m.name === 'move:on') on = m.ts; else if (on != null) { spans.push([on, m.ts]); on = null; } }
  const sum = (a) => a.reduce((x, y) => x + y, 0), q = (a, f) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * f))] ?? 0;
  const out = { size: info.size, level: info.level };
  for (const [phase, sel] of [['deal', (s) => s[1] < play], ['play', (s) => s[0] > play]]) {
    const S = spans.filter(sel), len = sum(S.map(([a, b]) => b - a)) / 1000, inside = (t) => S.some(([a, b]) => t >= a && t <= b);
    const rep = events.filter((e) => e.name === 'PipelineReporter' && e.pid === page && e.ph === 'b' && inside(e.ts));
    const states = {}; for (const e of rep) { const s = e.args?.chrome_frame_reporter?.state ?? '?'; states[s] = (states[s] ?? 0) + 1; }
    const busy = {};
    for (const e of events) if (e.ph === 'X' && e.dur > 0 && inside(e.ts) && /RunTask$|^ThreadControllerImpl::RunTask$|^ThreadPool_RunTask$/.test(e.name)) {
      const k = `${procs.get(e.pid)}/${names.get(`${e.pid}.${e.tid}`)}`; (busy[k] ??= []).push(e.dur / 1000);
    }
    const gpu = events.filter((e) => e.name === 'GPUTask' && e.ph === 'X' && inside(e.ts)).map((e) => e.dur / 1000);
    // Presented times, from the display compositor
    const disp = events.filter((e) => e.name === 'Display::FrameDisplayed' && inside(e.ts)).map((e) => e.ts / 1000).sort((a, b) => a - b);
    const dgap = disp.slice(1).map((t, i) => t - disp[i]).filter((g) => g < 200);
    out[phase] = { movingMs: Math.round(len), expected: Math.round(len / 16.67), shown: disp.length, states,
      displayGap: { p50: +q(dgap, 0.5).toFixed(1), p95: +q(dgap, 0.95).toFixed(1), worst: +q(dgap, 1).toFixed(0), over20: dgap.filter((g) => g > 20).length },
      gpuMsPerFrame: +(sum(gpu) / (len / 16.67)).toFixed(1),
      busyMsPerFrame: Object.fromEntries(Object.entries(busy).map(([k, a]) => [k, +(sum(a) / (len / 16.67)).toFixed(2)]).filter((x) => x[1] > 0.25).sort((a, b) => b[1] - a[1])) };
  }
  const g = info.gaps; out.raf = { n: g.length, p95: +q(g, 0.95).toFixed(1), worst: +q(g, 1).toFixed(0), over20: g.filter((x) => x > 20).length };
  out.errors = errors;
  console.log(JSON.stringify(out, null, 1));
} finally { await browser.close(); srv.close(); unlock(); }
process.exit(0);
