// @docs histogram
import { createChart, histogram, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(histogram);
  // A deterministic, roughly bell-shaped sample (sum of three uniforms).
  let seed = 7;
  const next = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const values = Float64Array.from({ length: 2000 }, () => 50 + 12 * (next() + next() + next() - 1.5));
  // `data` needs a numeric column named `values`; the bins are chosen by the default rule.
  return createChart(el, {
    type: 'histogram',
    title: 'Sample',
    data: { values },
    x: { label: 'Value' },
    y: { label: 'Count' },
  });
}
