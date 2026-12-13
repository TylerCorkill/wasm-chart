import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const xs = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const chart = createChart(el, {
    type: 'line',
    title: 'Curve: linear',
    curve: 'linear',
    markers: true,
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: xs, y: [2, 5, 3, 8, 6, 9, 4, 5, 7] } }],
  });
  // `curve` is 'linear' (the default), 'step' or 'monotone'.
  const bar = document.createElement('div');
  bar.className = 'live-example-controls';
  for (const curve of ['linear', 'step', 'monotone'] as const) {
    const button = document.createElement('button');
    button.textContent = curve;
    button.addEventListener('click', () => chart.update({ curve, title: `Curve: ${curve}` }));
    bar.append(button);
  }
  el.closest('[data-live-example]')!.append(bar);
  return chart;
}
