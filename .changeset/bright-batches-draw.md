---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

`gpu.wasm` now contains the GPU renderer: marks are grouped by kind into instance buffers and drawn in a handful of calls with 4x MSAA, on WebGPU or WebGL2. It also gains the WGSL front end of wgpu, so it grows by about 160 KB gzip. `canvas.wasm` is unchanged; it is listed because the shared wasm crate changed (X12).
