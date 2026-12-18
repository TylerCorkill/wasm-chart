// @docs createChart
// @docs line
// @docs register
import { createChart, line, register } from '@wasmchart/canvas';

const days = Array.from({ length: 40 }, (_, i) => i);

export function mount(el: HTMLElement) {
  // A chart type must be registered before a chart of that type is created.
  register(line);
  // `el` needs a definite size; the chart fills it and follows it when it changes.
  return createChart(el, {
    type: 'line',
    title: 'Two series',
    x: { field: 'day', label: 'Day' },
    y: { field: 'value', label: 'Value' },
    series: [
      { id: 'alpha', name: 'Alpha', data: { day: days, value: days.map((d) => 20 + 10 * Math.sin(d / 5)) } },
      { id: 'beta', name: 'Beta', data: { day: days, value: days.map((d) => 12 + d / 4) } },
    ],
  });
}
