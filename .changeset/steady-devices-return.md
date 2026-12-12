---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

`@wasmchart/gpu` charts redraw by themselves after a GPU device loss (WebGPU) or a WebGL2 context loss, on the same backend and from the scene they already hold. Up to 3 back-to-back attempts per loss; if they all fail, charts stay blank and `[wasmchart W050] GPU lost and could not be recovered` prints once per page. `@wasmchart/canvas` is listed because the shared wasm crates changed (X12).
