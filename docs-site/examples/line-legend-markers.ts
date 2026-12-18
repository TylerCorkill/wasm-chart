import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const x = [0, 1, 2, 3, 4, 5, 6, 7];
  return createChart(el, {
    type: 'line',
    title: 'Legend and markers',
    legend: true, // the default shows it for 2 or more series
    markers: false, // the default; a series can override it
    x: { field: 'x' },
    y: { field: 'y' },
    series: [
      { id: 'a', name: 'Default colour', data: { x, y: [1, 3, 2, 5, 4, 6, 5, 7] } },
      { id: 'b', name: 'Own colour', color: '#d55e00', markers: true, data: { x, y: [2, 2, 4, 3, 6, 5, 8, 6] } },
    ],
  });
}
