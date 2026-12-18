// @docs on
import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const x = [0, 1, 2, 3, 4, 5, 6, 7];
  const chart = createChart(el, {
    type: 'line',
    title: 'Hover or click a point',
    markers: true,
    x: { field: 'x' },
    y: { field: 'y' },
    series: [
      { id: 'a', name: 'A', data: { x, y: [2, 4, 3, 6, 5, 8, 7, 9] } },
      { id: 'b', name: 'B', data: { x, y: [1, 2, 4, 3, 5, 4, 6, 5] } },
    ],
  });
  const out = document.createElement('output');
  out.textContent = 'No event yet.';
  // Every `on` returns a function that removes the handler again.
  const offHover = chart.on('hover', (e) => {
    out.textContent = `hover: series ${e.series}, index ${e.index}, y ${(e.datum as { y: number }).y}; ${e.items.length} items at this x`;
  });
  const offClick = chart.on('click', (e) => {
    out.textContent = `click: series ${e.series}, index ${e.index}, pointer ${Math.round(e.pointer.x)},${Math.round(e.pointer.y)}`;
  });
  const offLeave = chart.on('leave', () => {
    out.textContent = 'leave';
  });
  void [offHover, offClick, offLeave];
  el.closest('[data-live-example]')!.append(out);
  return chart;
}
