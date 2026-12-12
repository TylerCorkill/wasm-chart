---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Core: add a d3-compatible band scale (`BandScale`) to `wasmchart-core` for categorical axes. `canvas.wasm` and `gpu.wasm` are listed because the shared wasm crate's dependency graph changed (X12).
