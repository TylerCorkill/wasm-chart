import '@wasmchart/canvas/element';
import { histogram, register, type BinsSpec, type WasmChartElement } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(histogram);
  let seed = 11;
  const next = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  // One array instance for the whole page: the data does not change, only the bins do.
  const values = Float64Array.from({ length: 2000 }, () => 30 + 8 * (next() + next() + next() - 1.5));
  const chart = document.createElement('wasm-chart') as WasmChartElement;
  chart.style.cssText = 'display:block;width:100%;height:100%';
  const show = (name: string, bins: BinsSpec) => {
    // Setting `spec` replaces the whole spec.
    chart.spec = { type: 'histogram', title: `bins: ${name}`, data: { values }, bins };
  };
  const options: [string, BinsSpec][] = [
    ['sturges', { method: 'sturges' }],
    ['scott', { method: 'scott' }],
    ['freedman-diaconis', { method: 'freedman-diaconis' }],
    ['count 12', { count: 12 }],
    ['width 2', { width: 2 }],
    ['thresholds', { thresholds: [10, 20, 25, 30, 35, 40, 50] }],
  ];
  show(...options[0]!);
  el.append(chart);
  const bar = document.createElement('div');
  bar.className = 'live-example-controls';
  for (const [name, bins] of options) {
    const button = document.createElement('button');
    button.textContent = name;
    button.addEventListener('click', () => show(name, bins));
    bar.append(button);
  }
  el.closest('[data-live-example]')!.append(bar);
  return chart;
}
