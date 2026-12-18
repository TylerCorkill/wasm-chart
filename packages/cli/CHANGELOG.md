# @wasmchart/cli

## 0.1.0

### Minor Changes

- b792720: Add `@wasmchart/cli` with the `wasmchart trim [dir]` command: after a Next.js Turbopack build, it removes the charts the app does not use from `canvas*.wasm` and `gpu*.wasm`, renames the wasm and rewrites every reference, so `"postbuild": "wasmchart trim .next"` ships a trimmed wasm.
- fb4dd06: Set up the release pipeline: every public package ships `LICENSE-MIT` and `LICENSE-APACHE`, an allowlisted `files` list, `repository`, `homepage`, `keywords` and `publishConfig`, and the six packages are checked together by a dry-run publish at 0.1.0.
