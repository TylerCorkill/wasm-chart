---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

`@wasmchart/gpu`: `createChart` now clears its canvas through wgpu (WebGPU, or WebGL2 when WebGPU is unavailable), sharing one GPU device per page. New `init({ gpu: { backend: 'auto' | 'webgpu' | 'webgl2' } })` chooses the backend; it must come before the first chart. `canvas.wasm` is listed because the shared wasm crate changed (X12).
