---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

GPU charts on one page now share one wgpu device, queue and set of pipelines. On WebGL2 they also share one `OffscreenCanvas` context and each frame is handed to the chart canvas through `transferToImageBitmap`, so a dashboard of many charts stays under the browser's WebGL context cap. `gpu.wasm` grows slightly; `canvas.wasm` is unchanged and is listed because the shared wasm crate changed (X12).
