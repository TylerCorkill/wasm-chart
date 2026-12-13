// @docs destroy
import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const chart = createChart(el, {
    type: 'line',
    title: 'Destroy me',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4], y: [3, 1, 4, 1, 5] } }],
  });
  const out = document.createElement('output');
  out.textContent = 'alive';
  const button = document.createElement('button');
  button.textContent = 'Destroy';
  button.addEventListener('click', () => {
    // Removes the canvas and frees the chart's memory; calling it again does nothing.
    chart.destroy();
    chart.destroy();
    out.textContent = `destroyed; ${el.querySelectorAll('canvas').length} canvas elements left in the container`;
  });
  const bar = document.createElement('div');
  bar.className = 'live-example-controls';
  bar.append(button);
  el.closest('[data-live-example]')!.append(bar, out);
  return chart;
}
