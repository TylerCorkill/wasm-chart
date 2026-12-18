// @docs VERSION
import { createChart, line, register, VERSION } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const out = document.createElement('output');
  // The version of the package that is running.
  out.textContent = `VERSION: ${VERSION}`;
  el.closest('[data-live-example]')!.append(out);
  return createChart(el, {
    type: 'line',
    title: 'Hello',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3], y: [1, 2, 4, 3] } }],
  });
}
