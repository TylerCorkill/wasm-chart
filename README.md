# wasm-chart

Charts for the web, rendered by a Rust engine compiled to WebAssembly. Two npm packages share one API: `@wasmchart/canvas` (Canvas2D) and `@wasmchart/gpu` (WebGPU, WebGL2 fallback).

## Building

1. Rust toolchain: installed automatically from `rust-toolchain.toml` by rustup.
2. wasm-bindgen CLI, matching the crate version in `Cargo.lock`: `cargo install wasm-bindgen-cli --version 0.2.130 --locked`
3. `pnpm install`
4. `pnpm build` (builds `canvas.wasm` and `gpu.wasm`, then the packages). `pnpm build:wasm` builds only the wasm and prints its sizes.

`pnpm typecheck` needs `pnpm build:wasm` first: the packages import the generated wasm-bindgen glue and its `.d.ts`. `pnpm check:ssr` builds, packs both packages and imports them in Node with browser globals forbidden.
