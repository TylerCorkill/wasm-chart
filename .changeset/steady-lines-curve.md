---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

New chart: `line`. `import { line, register, createChart } from '@wasmchart/canvas'` (or `@wasmchart/gpu`), then `register(line)` and `createChart(el, { type: 'line', … })` draws one or more series as lines, with `curve: 'linear' | 'step' | 'monotone'`, gaps at missing values, and a dot for a point with no neighbours. Both `.wasm` files gain the `line_build` export.
