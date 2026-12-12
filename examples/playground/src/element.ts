// Manual demo of the <wasm-chart> element (WART-42): the release build of @wasmchart/canvas, no test hooks.
import '@wasmchart/canvas/auto';
import { Gen } from '../../../tests/fixtures/gen';

type ChartEl = HTMLElement & { spec: object | null };

const el = document.getElementById('chart') as ChartEl;
const status = document.getElementById('status')!;
let seed = 42;
let titled = false;

function values(): Float64Array {
  const gen = new Gen(seed);
  return Float64Array.from({ length: 1000 }, () => gen.normal());
}

let current = values();
const spec = () => ({ type: 'histogram', ...(titled ? { title: 'Normal, 1,000 values' } : {}), data: { values: current } });

for (const type of ['chart-hover', 'chart-leave', 'chart-click']) {
  el.addEventListener(type, (e) => {
    const d = (e as CustomEvent).detail as { index?: number } | undefined;
    status.textContent = `${type}${d?.index === undefined ? '' : ` (bin ${d.index})`}`;
  });
}

el.spec = spec();
document.getElementById('reseed')!.addEventListener('click', () => {
  seed += 1;
  current = values();
  el.spec = spec();
});
document.getElementById('retitle')!.addEventListener('click', () => {
  titled = !titled;
  // The same data instance: only the title is laid out again.
  el.spec = spec();
});
