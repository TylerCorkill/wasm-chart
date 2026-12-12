---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Add `createChart(el, spec)` and the `Chart` type. In `@wasmchart/canvas` the chart's canvas is cleared to the light theme background through Canvas2D; in `@wasmchart/gpu` the canvas stays blank until the wgpu clear is wired.
