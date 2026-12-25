// Renders minutes of the game's music in Chrome to a WAV file. node music.mjs <web> <passages> <out.wav>
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const [root, n, out] = process.argv.slice(2);
const srv = http.createServer((q, r) => { const f = path.join(root, q.url === '/' ? 'robots.txt' : decodeURI(q.url.split('?')[0])); fs.readFile(f, (e, d) => { r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : 'text/html' }); r.end(d ?? ''); }); }).listen(0);
const b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage();
await p.goto(`http://localhost:${srv.address().port}/`);
const r = await p.evaluate(async (n) => {
  const { compose, render, LENGTH } = await import('/js/music.js'), S = 24000, state = {}, len = Math.ceil((n * LENGTH + 8) * S);
  const mix = [new Float32Array(len), new Float32Array(len)], ms = [], build = [];
  for (let k = 0; k < n; k++) {
    const t = performance.now(), notes = compose(state), job = render(notes); build.push(performance.now() - t);
    const buf = await job; ms.push(performance.now() - t);
    const at = Math.round(k * LENGTH * S);
    for (const c of [0, 1]) { const d = buf.getChannelData(c); for (let i = 0; i < d.length && at + i < len; i++) mix[c][at + i] += d[i]; }
  }
  const pcm = new Int16Array(len * 2); let peak = 0;
  for (let i = 0; i < len; i++) for (const c of [0, 1]) { peak = Math.max(peak, Math.abs(mix[c][i])); pcm[i * 2 + c] = Math.max(-1, Math.min(1, mix[c][i])) * 32767; }
  let s = ''; const u = new Uint8Array(pcm.buffer); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
  return { ms, build, peak, data: btoa(s) };
}, +n);
const d = Buffer.from(r.data, 'base64'), h = Buffer.alloc(44);
h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(24000, 24); h.writeUInt32LE(96000, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
fs.writeFileSync(out, Buffer.concat([h, d]));
console.log('peak', r.peak.toFixed(3), 'render ms', r.ms.map(Math.round).join(' '), 'page ms', r.build.map((x) => x.toFixed(0)).join(' '));
await b.close(); srv.close();
