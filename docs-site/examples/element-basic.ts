// A <wasm-chart> element: set `spec` (and `data`) as JS properties, never as attributes.
import '@wasmchart/canvas/element';
import { histogram, line, register, type WasmChartElement } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  // The element needs the chart types registered (the `/auto` entry does it for you).
  register(line, histogram);
  const chart = document.createElement('wasm-chart') as WasmChartElement;
  chart.style.cssText = 'display:block;width:100%;height:100%';
  chart.spec = {
    type: 'line',
    title: 'A <wasm-chart> element',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4, 5], y: [2, 5, 3, 6, 4, 7] } }],
  };
  el.append(chart);
  // `chart.chart` is the same chart handle `createChart` returns.
  return chart;
}
