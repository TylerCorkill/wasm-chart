---
'@wasmchart/cli': minor
---

Add `@wasmchart/cli` with the `wasmchart trim [dir]` command: after a Next.js Turbopack build, it removes the charts the app does not use from `canvas*.wasm` and `gpu*.wasm`, renames the wasm and rewrites every reference, so `"postbuild": "wasmchart trim .next"` ships a trimmed wasm.
