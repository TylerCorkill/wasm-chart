# wasm-chart

Charts for the web, rendered by a Rust engine compiled to WebAssembly. Two npm packages share one API: `@wasmchart/canvas` (Canvas2D) and `@wasmchart/gpu` (WebGPU, WebGL2 fallback).

## Building

1. Rust toolchain: installed automatically from `rust-toolchain.toml` by rustup.
2. wasm-bindgen CLI, matching the crate version in `Cargo.lock`: `cargo install wasm-bindgen-cli --version 0.2.130 --locked`
3. `pnpm install`
4. `pnpm build` (builds `canvas.wasm` and `gpu.wasm`, then the packages). `pnpm build:wasm` builds only the wasm and prints its sizes.

`pnpm typecheck` needs `pnpm build:wasm` and `node bench/ts-vs-wasm/scripts/build.mjs` first: the packages and the benchmark import generated wasm-bindgen glue and its `.d.ts`. `pnpm check:ssr` builds, packs both packages and imports them in Node with browser globals forbidden.

## The `<wasm-chart>` element

`import '@wasmchart/canvas/element'` (or `@wasmchart/gpu/element`) defines `<wasm-chart>`; set `el.spec` (and `el.data`) as JS properties. `@wasmchart/<pkg>/auto` also registers every chart, and `https://cdn.jsdelivr.net/npm/@wasmchart/canvas/auto.js` loaded with `<script type="module">` is all a plain HTML page needs. Setting `el.spec` replaces the whole spec; keep the same data instance when the data is unchanged.

Two packages on one page: the second `element` or `auto` entry finds the tag taken and logs warning W060 (it cannot be silenced at import, because it runs before `init`). Import only one package's `element`/`auto` entry and define the other yourself: `import { defineElement } from '@wasmchart/gpu'; defineElement('wasm-chart-gpu')`.

## Testing

- `pnpm test`: unit tests (Vitest). `cargo test --workspace`: Rust tests.
- `pnpm test:browser`: Playwright, after `pnpm build` (the specs use the built `dist/`). One root config with four projects: `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit`.
- `packages/conformance/scripts/prepare-static.mjs` packs both packages into `.static/` (after `pnpm build`) and `static-server.mjs --root .static` serves them like a CDN on port 4180 (`WASMCHART_STATIC_PORT`); the Playwright config starts it for the auto-entry spec.
- CI (`.github/workflows/ci.yml`) runs `rust`, `build` and one `browser (<project>)` job per project. Gating: `rust`, `build`, `browser (chromium-webgl2)`, `browser (chromium-webgpu)` (the runner's software WebGPU adapter). Non-gating: `browser (firefox)` and `browser (webkit)` until WART-51. Firefox has no WebGL2 on the runner, so that one assertion is skipped there.
