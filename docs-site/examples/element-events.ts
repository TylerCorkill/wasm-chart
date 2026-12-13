// The element's DOM events carry the chart handle's event object in `detail`.
import '@wasmchart/canvas/element';
import { line, register, type WasmChartElement } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const chart = document.createElement('wasm-chart') as WasmChartElement;
  chart.style.cssText = 'display:block;width:100%;height:100%';
  chart.spec = {
    type: 'line',
    title: 'Hover or click a point',
    markers: true,
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', name: 'A', data: { x: [0, 1, 2, 3, 4, 5], y: [2, 5, 3, 6, 4, 7] } }],
  };
  const out = document.createElement('output');
  out.textContent = 'No event yet.';
  chart.addEventListener('chart-hover', (e) => {
    out.textContent = `chart-hover: series ${e.detail.series}, index ${e.detail.index}`;
  });
  chart.addEventListener('chart-click', (e) => {
    out.textContent = `chart-click: series ${e.detail.series}, index ${e.detail.index}`;
  });
  chart.addEventListener('chart-leave', () => {
    out.textContent = 'chart-leave';
  });
  el.append(chart);
  el.closest('[data-live-example]')!.append(out);
  return chart;
}
