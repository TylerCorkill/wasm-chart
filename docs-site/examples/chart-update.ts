// @docs update
import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const chart = createChart(el, {
    type: 'line',
    title: 'Before update',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4, 5], y: [2, 4, 3, 6, 5, 8] } }],
  });
  let markers = false;
  const bar = document.createElement('div');
  bar.className = 'live-example-controls';
  const title = document.createElement('button');
  title.textContent = 'Change the title';
  // `update` deep-merges the partial spec into the current one. Arrays (such as `series`) are replaced whole.
  title.addEventListener('click', () => chart.update({ title: 'After update' }));
  const toggle = document.createElement('button');
  toggle.textContent = 'Toggle markers';
  toggle.addEventListener('click', () => chart.update({ markers: (markers = !markers) }));
  bar.append(title, toggle);
  el.closest('[data-live-example]')!.append(bar);
  return chart;
}
