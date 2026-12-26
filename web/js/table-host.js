// Runs a Table3D for whoever sends it messages: { canvas, options } first, then { id, call, args }.
import { Table3D } from './table3d.js';

const EVENTS = ['sound', 'reach', 'choose', 'play', 'refused', 'cursor', 'level'];

export function host(post, opened) {
  let table;
  return async ({ canvas, options, id, call, args }) => {
    if (canvas) {
      try {
        table = new Table3D(canvas, options);
      } catch (e) {
        console.warn(e);
        return post({ failed: true });
      }
      for (const on of EVENTS) table.on[on] = (...a) => post({ on, args: a });
      opened?.(table);
      if (table.soft) post({ on: 'soft', args: [] });
      return post({ ready: true });
    }
    await table?.[call](...args);
    if (id) post({ id });
  };
}
