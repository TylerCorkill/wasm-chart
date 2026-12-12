---
'@wasmchart/gpu': patch
---

A lost GPU device no longer panics the wasm module: renderers on it skip their frames with one `console.error`, and the next chart on the page gets a new device. The per-renderer uniform buffer is no longer mapped at creation, which threw a `RangeError` (turned into a panic) on a lost device.
