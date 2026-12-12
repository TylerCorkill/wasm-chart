# wasm-chart

Charts for the web, rendered by a Rust engine compiled to WebAssembly. Two npm packages share one API: `@wasmchart/canvas` (Canvas2D) and `@wasmchart/gpu` (WebGPU, WebGL2 fallback).

## Building

1. Rust toolchain: installed automatically from `rust-toolchain.toml` by rustup.
2. wasm-bindgen CLI, matching the crate version in `Cargo.lock`: `cargo install wasm-bindgen-cli --version 0.2.130 --locked`
3. `pnpm install`
4. `pnpm build` (builds `canvas.wasm` and `gpu.wasm`, then the packages). `pnpm build:wasm` builds only the wasm and prints its sizes.

`pnpm typecheck` needs `pnpm build:wasm` and `node bench/ts-vs-wasm/scripts/build.mjs` first: the packages and the benchmark import generated wasm-bindgen glue and its `.d.ts`. `pnpm check:ssr` builds, packs both packages and imports them in Node with browser globals forbidden.

## Testing

- `pnpm test`: unit tests (Vitest). `cargo test --workspace`: Rust tests.
- `pnpm test:browser`: Playwright, after `pnpm build` (the specs use the built `dist/`). One root config with four projects: `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit`.
- CI (`.github/workflows/ci.yml`) runs `rust`, `build` and one `browser (<project>)` job per project. Gating: `rust`, `build`, `browser (chromium-webgl2)`, `browser (chromium-webgpu)` (the runner's software WebGPU adapter). Non-gating: `browser (firefox)` and `browser (webkit)` until WART-51. Firefox has no WebGL2 on the runner, so that one assertion is skipped there.
