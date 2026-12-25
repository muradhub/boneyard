# Browser tools

They need Chrome, and `npm i playwright` (plus `esbuild` for the last one) in this folder.

| Command | What it does |
|---|---|
| `node perf.mjs ../../web --quick --here` | Frame pacing and drawing cost without a window. `--here` draws in the page, which the cost figures need |
| `node screen.mjs ../../web --tag a`, then `python screen_read.py a -v` and `python screen_gpu.py a` | Opens a real window, plays with sound on, and lists every frame that came late while tiles moved, with what was running at that moment. The most honest test |
| `node mouse.mjs ../../web` | Clicks and drags tiles with a real mouse. `--here` draws in the page, `--broken` makes the table's thread fail to load |
| `node music.mjs ../../web 8 out.wav` | Four minutes of the background music as a file |
| `npx esbuild three-entry.js --bundle --format=esm --minify --legal-comments=inline --outfile=../../web/vendor/three.js` | Rebuilds the trimmed three.js. Check the table's colours afterwards: `matt()` in `table3d.js` relies on names inside it |
