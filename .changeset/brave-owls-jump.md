---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

gpu.wasm now includes wgpu (WebGPU with a WebGL2 fallback) and temporary `spike_` exports from the WART-7 spike. canvas.wasm is unchanged byte for byte; it is listed because the shared wasm crate changed (X12).
