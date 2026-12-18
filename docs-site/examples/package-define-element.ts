// @docs defineElement
import { defineElement, line, register, type WasmChartElement } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  // Define the element under a name of your choice (the default is "wasm-chart"; importing
  // '@wasmchart/canvas/element' defines that one). A taken name logs warning W060 and is skipped.
  defineElement('docs-chart');
  const chart = document.createElement('docs-chart') as WasmChartElement;
  chart.style.cssText = 'display:block;width:100%;height:100%';
  chart.spec = {
    type: 'line',
    title: 'A <docs-chart> element',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4], y: [2, 5, 3, 6, 4] } }],
  };
  el.append(chart);
  return chart;
}
