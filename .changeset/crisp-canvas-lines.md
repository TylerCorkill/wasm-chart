---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

Render: add the `Renderer` trait, `RenderError` and the Canvas2D `CanvasRenderer` to `wasmchart-render`, drawing rects, paths, lines and points with device-pixel-snapped lines at any DPR. `canvas.wasm` grows by the renderer; `gpu.wasm` is listed because the shared crates changed (X12).
