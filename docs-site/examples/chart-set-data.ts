// @docs setData
import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const x = Array.from({ length: 50 }, (_, i) => i);
  const chart = createChart(el, {
    type: 'line',
    title: 'Live data',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'signal', data: { x, y: x.map((i) => Math.sin(i / 6)) } }],
  });
  let phase = 0;
  const button = document.createElement('button');
  button.textContent = 'Replace the data';
  // `setData(seriesId, columns)` replaces one series' data without touching the rest of the spec.
  // Pass a new array for new data; never change an array in place.
  button.addEventListener('click', () => {
    phase += 1;
    chart.setData('signal', { x, y: x.map((i) => Math.sin(i / 6 + phase)) });
  });
  const bar = document.createElement('div');
  bar.className = 'live-example-controls';
  bar.append(button);
  el.closest('[data-live-example]')!.append(bar);
  return chart;
}
