# @wasmchart/webpack-plugin

## 0.1.0

### Minor Changes

- 4004fd1: Add `@wasmchart/webpack-plugin`: a webpack 5 plugin that removes the charts an app does not use from `canvas.wasm` / `gpu.wasm` in production builds, renames the trimmed file and rewrites every reference.
- fb4dd06: Set up the release pipeline: every public package ships `LICENSE-MIT` and `LICENSE-APACHE`, an allowlisted `files` list, `repository`, `homepage`, `keywords` and `publishConfig`, and the six packages are checked together by a dry-run publish at 0.1.0.
