import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const x = Array.from({ length: 30 }, (_, i) => i);
  // `scale: 'log'` needs positive values; values <= 0 are drawn as gaps, with warning W010.
  return createChart(el, {
    type: 'line',
    title: 'Logarithmic y axis',
    x: { field: 'x' },
    y: { field: 'y', scale: 'log' },
    series: [{ id: 'growth', data: { x, y: x.map((i) => 2 ** (i / 3)) } }],
  });
}
