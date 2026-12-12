---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Faster GPU line drawing: a redraw of an unchanged scene reuses the instance buffers instead of batching and uploading again, round joins and caps are drawn as one triangle strip with only as many sides as their width needs, and solid strokes use shaders without dash support. `canvas.wasm` is unchanged apart from the shared crate; it is listed because the shared wasm crate changed (X12).
