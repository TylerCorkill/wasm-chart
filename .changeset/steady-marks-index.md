---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Core: add the `Scene` and `Mark` types (serde JSON, camelCase), path flattening, pixel snapping and a CPU hit-test index (nearest vertex/point, inside rect/point disc) in `wasmchart-core`. `canvas.wasm` and `gpu.wasm` are listed because the shared wasm crate's dependency graph changed (X12).
