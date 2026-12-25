import { host } from './table-host.js';

const receive = host((m) => postMessage(m));
onmessage = ({ data }) => {
  if (data.canvas && !self.requestAnimationFrame) postMessage({ failed: true }); // nothing to draw in step with
  else receive(data);
};
