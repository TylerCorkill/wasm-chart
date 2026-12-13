import { createChart, histogram, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(histogram);
  let seed = 3;
  const next = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const values = Float64Array.from({ length: 1500 }, () => 5 * (next() + next()));
  const chart = createChart(el, {
    type: 'histogram',
    title: 'normalize: count',
    data: { values },
    y: { normalize: 'count' },
  });
  // 'count' (the default), 'density' (area 1) or 'percent' (ticks end in %).
  const bar = document.createElement('div');
  bar.className = 'live-example-controls';
  for (const normalize of ['count', 'density', 'percent'] as const) {
    const button = document.createElement('button');
    button.textContent = normalize;
    button.addEventListener('click', () => chart.update({ y: { normalize }, title: `normalize: ${normalize}` }));
    bar.append(button);
  }
  el.closest('[data-live-example]')!.append(bar);
  return chart;
}
