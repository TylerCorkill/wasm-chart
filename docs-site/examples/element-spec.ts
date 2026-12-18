// How a <wasm-chart> treats `spec` and `data` (A5).
import '@wasmchart/canvas/element';
import { line, register, type WasmChartElement } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const x = Array.from({ length: 30 }, (_, i) => i);
  // Keep the SAME typed array while the data is unchanged; pass a NEW one for new data.
  let y = Float64Array.from(x, (i) => Math.sin(i / 4));
  const chart = document.createElement('wasm-chart') as WasmChartElement;
  chart.style.cssText = 'display:block;width:100%;height:100%';
  const spec = (title: string) => ({
    type: 'line' as const,
    title,
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x, y } }],
  });
  chart.spec = spec('first spec');
  el.append(chart);
  const out = document.createElement('output');
  out.textContent = 'Click a button.';
  const bar = document.createElement('div');
  bar.className = 'live-example-controls';
  const add = (label: string, run: () => void) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.addEventListener('click', run);
    bar.append(button);
  };
  // Replaces the whole spec; the data array is the same instance, so nothing is rebinned or re-read.
  add('New title, same data', () => {
    chart.spec = spec('second spec');
    out.textContent = 'spec replaced, data array unchanged: only the title was redrawn';
  });
  // A structurally equal spec is a no-op.
  add('Set an equal spec', () => {
    chart.spec = spec('second spec');
    out.textContent = 'equal spec: nothing happened';
  });
  // New data: a new array, never `y[0] = 1`.
  add('New data', () => {
    y = Float64Array.from(x, (i) => Math.cos(i / 4));
    chart.spec = spec('new data');
    out.textContent = 'a new array instance: the data was read again';
  });
  el.closest('[data-live-example]')!.append(bar, out);
  return chart;
}
