// Runs the AI off the main thread. It only ever receives redacted views.
import { PolicyNet } from './net.js';
import { rookie, club, consult, lookahead, MASTER } from './players.js';

const ready = PolicyNet.load(new URL('../model', import.meta.url).href);
ready.then(() => postMessage({ type: 'ready' }), (e) => postMessage({ type: 'failed', error: String(e) }));

onmessage = async ({ data: { id, level, view } }) => {
  try {
    const net = await ready.catch(() => null);
    let out;
    if (!net) out = { action: club(view) };
    else if (level === 'rookie') out = { ...consult(net, view), action: rookie(view) };
    else if (level === 'regular') out = { ...consult(net, view), action: club(view) };
    else if (level === 'master') out = lookahead(net, view, MASTER);
    else out = consult(net, view);
    postMessage({ type: 'move', id, ...out });
  } catch (e) {
    postMessage({ type: 'move', id, action: club(view), error: String(e) });
  }
};
