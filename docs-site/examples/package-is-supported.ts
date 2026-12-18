// @docs isSupported
import { createChart, isSupported, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const out = document.createElement('output');
  out.textContent = 'isSupported(): checking...';
  // Never throws and never loads the engine: false on a server or in a browser without a 2D canvas.
  void isSupported().then((ok) => {
    out.textContent = `isSupported(): ${ok}`;
  });
  el.closest('[data-live-example]')!.append(out);
  return createChart(el, {
    type: 'line',
    title: 'Drawn when supported',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3], y: [2, 1, 3, 2] } }],
  });
}
