import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  // null, undefined and NaN in a column are missing values: the line breaks there.
  return createChart(el, {
    type: 'line',
    title: 'Gaps break the line',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [
      {
        id: 'sensor',
        data: { x: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], y: [3, 4, 6, null, null, 7, 5, null, 8, 9] },
      },
    ],
  });
}
