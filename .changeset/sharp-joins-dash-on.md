---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

The GPU renderer now draws thick lines like Canvas2D and SVG: round, bevel and miter joins (miter limit 4), butt, round and square caps, and dash patterns on Lines and Paths. `canvas.wasm` is unchanged; it is listed because the shared wasm crate changed (X12).
