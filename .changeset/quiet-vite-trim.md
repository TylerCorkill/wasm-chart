---
'@wasmchart/vite-plugin': minor
---

Add `@wasmchart/vite-plugin`: a Vite plugin (`plugins: [wasmchart()]`) that removes the charts an app does not use from `canvas.wasm` and `gpu.wasm` in production builds, renames the wasm and rewrites every reference.
