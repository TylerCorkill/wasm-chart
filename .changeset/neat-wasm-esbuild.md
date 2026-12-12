---
'@wasmchart/esbuild-plugin': minor
---

Add `@wasmchart/esbuild-plugin`: an esbuild plugin that removes the charts a bundle does not use from `canvas.wasm` and `gpu.wasm` and copies the trimmed file next to the bundle under a hashed name. It also works inside Angular CLI apps through `@angular-builders/custom-esbuild`.
