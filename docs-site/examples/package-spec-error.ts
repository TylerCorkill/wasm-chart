// @docs ChartSpecError
import { ChartSpecError, createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const chart = createChart(el, {
    type: 'line',
    title: 'A valid spec draws',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2], y: [1, 3, 2] } }],
  });
  const out = document.createElement('output');
  try {
    // A call the chart cannot accept throws a ChartSpecError that names the offending path.
    chart.setData('no-such-series', { x: [0, 1], y: [1, 2] });
  } catch (err) {
    if (err instanceof ChartSpecError) {
      out.textContent = `ChartSpecError at path ${err.path}: ${err.detail}`;
    } else {
      throw err;
    }
  }
  el.closest('[data-live-example]')!.append(out);
  return chart;
}
