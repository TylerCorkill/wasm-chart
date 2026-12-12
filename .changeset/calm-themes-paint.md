---
'@wasmchart/canvas': minor
'@wasmchart/gpu': minor
---

The core now has theme tokens with light and dark presets; layout and guides read their colours, fonts and spacing from them. The Canvas2D and GPU clears use the light background token (same white). Both wasm packages are listed because the shared wasm crate changed (X12).
