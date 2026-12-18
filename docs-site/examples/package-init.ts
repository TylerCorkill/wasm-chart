// @docs init
import { createChart, init, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const out = document.createElement('output');
  out.textContent = 'init(): loading the engine...';
  // `init()` loads the engine ahead of the first chart. It is optional: charts load it on demand.
  // Options: `{ wasm }` (where the .wasm is), `{ warnings: false }`, and `{ gpu }` (@wasmchart/gpu only).
  void init().then(() => {
    out.textContent = 'init(): the engine is loaded';
  });
  el.closest('[data-live-example]')!.append(out);
  return createChart(el, {
    type: 'line',
    title: 'Drawn after init()',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4], y: [1, 3, 2, 4, 3] } }],
  });
}
