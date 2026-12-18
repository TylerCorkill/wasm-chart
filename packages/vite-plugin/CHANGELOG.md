# @wasmchart/vite-plugin

## 0.1.0

### Minor Changes

- 2ee5b93: Add `@wasmchart/vite-plugin`: a Vite plugin (`plugins: [wasmchart()]`) that removes the charts an app does not use from `canvas.wasm` and `gpu.wasm` in production builds, renames the wasm and rewrites every reference.
- fb4dd06: Set up the release pipeline: every public package ships `LICENSE-MIT` and `LICENSE-APACHE`, an allowlisted `files` list, `repository`, `homepage`, `keywords` and `publishConfig`, and the six packages are checked together by a dry-run publish at 0.1.0.
