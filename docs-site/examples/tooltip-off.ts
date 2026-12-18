import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const chart = createChart(el, {
    type: 'line',
    title: 'No tooltip, hover events still fire',
    tooltip: false,
    markers: true,
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4, 5], y: [2, 5, 3, 6, 4, 7] } }],
  });
  const out = document.createElement('output');
  out.textContent = 'hover events: 0';
  let count = 0;
  chart.on('hover', () => {
    out.textContent = `hover events: ${++count}`;
  });
  el.closest('[data-live-example]')!.append(out);
  return chart;
}
