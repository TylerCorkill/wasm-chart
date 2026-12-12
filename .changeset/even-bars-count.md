---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

New chart: `histogram`. `import { histogram, register, createChart } from '@wasmchart/canvas'` (or `@wasmchart/gpu`), then `register(histogram)` and `createChart(el, { type: 'histogram', data: { values }, … })` bins one numeric column and draws it as bars, with `y: { normalize: 'count' | 'density' | 'percent' }` (percent ticks end in `%`) and `bins` by rule, count, width or explicit thresholds. Both `.wasm` files gain the `histogram_build` export.
