# @wasmchart/esbuild-plugin

## 0.1.0

### Minor Changes

- 347514a: Add `@wasmchart/esbuild-plugin`: an esbuild plugin that removes the charts a bundle does not use from `canvas.wasm` and `gpu.wasm` and copies the trimmed file next to the bundle under a hashed name. It also works inside Angular CLI apps through `@angular-builders/custom-esbuild`.
- fb4dd06: Set up the release pipeline: every public package ships `LICENSE-MIT` and `LICENSE-APACHE`, an allowlisted `files` list, `repository`, `homepage`, `keywords` and `publishConfig`, and the six packages are checked together by a dry-run publish at 0.1.0.
