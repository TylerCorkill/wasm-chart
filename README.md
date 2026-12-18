# wasm-chart

Charts for the web, rendered by a Rust engine compiled to WebAssembly. Two npm packages share one API: `@wasmchart/canvas` (Canvas2D) and `@wasmchart/gpu` (WebGPU, WebGL2 fallback).

Documentation, with live examples: <https://tylercorkill.github.io/Wasm-chart/>.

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

## Budgets

The `budgets` CI job (required) fails a PR that exceeds a size budget or runs more than 2x slower than the committed CI speed baseline. `budgets.json` at the repo root is the only place holding limits and baselines. The job writes a table to its summary, one row per budget, with the budget key, limit, measured value and result. A failing row also prints an `::error::` line naming the budget and the measured value.

- Size (fails the PR): `canvas-wasm-gzip`, `gpu-wasm-gzip` (gzip level 9, 1 KB = 1024 bytes) and `canvas-wasm-trimmed-line` (WART-43's rule). Size limits change only by owner decision (D11 in `docs/decisions.md`); do not edit them to make a PR pass.
- Speed (CI regression guard only): fails when a measurement is more than `factor` x `ciBaselineMs`. `targetMs` is the plan target, informational. The real targets are measured on the owner's Mac (`docs/perf/`). The `gpu-webgpu` speed keys are report-only (`reportOnly` in `budgets.json`, shown as `skipped: report-only`): CI's software WebGPU loses its device shortly after first GPU work (WART-25) and the renderer does not recover it (WART-40), so those rows can measure skipped frames, and some runs have no adapter. `gpu-webgl2` and `canvas` keys are enforced.
- A flaky speed row: re-run the job by hand.
- An intended slowdown, or a new runner image: download the `perf-measurements` artifact of one CI run of the PR and run `node scripts/budgets/update-baseline.mjs --measurements <downloaded measurements.json>`, then commit `budgets.json` and note it in the PR. Use a single run, never an average.
- Locally, after `pnpm build`, `node packages/trim/scripts/build-unstripped.mjs`, `pnpm --filter @wasmchart/trim build` and with twiggy installed: `node scripts/budgets/measure-size.mjs` writes the size keys into `.budgets/measurements.json` (git-ignored; `node scripts/perf.mjs --ci` writes the speed keys), then `node scripts/budgets/check.mjs`.
