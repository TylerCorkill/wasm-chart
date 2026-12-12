---
id: WART-32
title: Meet line chart performance budgets
status: ready
groomed: 2026-12-11, 2 rounds
tracker: https://linear.app/theboiler/issue/WART-32
depends-on: [WART-9, WART-10, WART-24, WART-25, WART-26, WART-27, WART-28, WART-30, WART-31, WART-56]
---

## Why
The GPU package exists for large data, and both packages promise quick first draws (plan "Quality budgets": first draw of a 10k-point line under 16 ms in both packages; redraw of a 1M-point line under 16 ms on WebGPU and WebGL2). M2 is done only when the GPU package meets the 1M redraw budget. This ticket builds the perf page, script and CI job, optimises until the budgets are met on a Mac, and commits the numbers. Limits, CI baselines and failing PRs are WART-52's (X5).

## Scope
**In scope**
- `examples/perf/`: private workspace package `wasmchart-perf` (Vite), built with `vite build` and served with `vite preview` for every run. Query `?case=line-10k-first|line-1m-redraw&package=canvas|gpu&backend=webgpu|webgl2&dpr=1|2`. The page loops over runs and sets `window.__perfResults = { case, package, backend, dpr, runs: number[], median, p90, min, max, userAgent, adapterInfo }` (ms; p90 nearest-rank). WART-35 adds its cases to this page.
- `scripts/perf.mjs`, two modes:
  - `--ci`: Playwright Chromium with WART-10's WebGPU flags; writes `.budgets/measurements.json` as a flat `{ "<key>": medianMs }` with X5's keys (merging with keys already in the file).
  - `--mac`: drives the installed stable Chrome, Firefox and Safari with `selenium-webdriver` (chromedriver, geckodriver, `safaridriver`; header comment documents `safaridriver --enable`). Rewrites the table between `<!-- perf:table:start -->` and `<!-- perf:table:end -->` in `docs/perf/line.md`, keeping the hand-written notes around it, and records machine model, chip, macOS, browser versions and date.
- CI job `perf` in WART-10's workflow: `pnpm build`, `node scripts/perf.mjs --ci`, upload `.budgets/measurements.json` as artifact `perf-measurements`. Job timeout 15 min.
- `crates/wasmchart-wasm/src/bench.rs` (created here; WART-35 adds to it): two `#[cfg(feature = "fixtures")] #[wasm_bindgen]` exports (X15), present only in the test wasm:
  - `async fn fixture_bench_line_first_draw(canvas: HtmlCanvasElement, x: &[f64], y: &[f64], dpr: f32) -> Result<f64, JsValue>`
  - `async fn fixture_bench_line_redraw(canvas: HtmlCanvasElement, x: &[f64], y: &[f64], dpr: f32) -> Result<f64, JsValue>`
  
  Each returns one run's time in ms (`performance.now()` read inside wasm), measured as in Behaviour.
- Optimisations in `wasmchart-render` (Canvas2D, wgpu) and the line pipeline needed to meet the budgets, e.g. keeping GPU instance buffers across redraws, no per-point allocation, building the Canvas2D path in one pass.

**Out of scope**
- `budgets.json`, limits, CI baselines (`ciBaselineMs`), the `budgets` job, `check.mjs`, `update-baseline.mjs`, required checks: WART-52 (X5). There is no `docs/perf/ci-baseline.json`.
- Histogram binning cases: WART-35 (adds them to this page and script).
- Downsampling (LTTB) or any change to what is drawn. Worker rendering and GPU compute (D14).
- `setData` timing (WART-36). Lines with markers (not budgeted).
- The X7 test hook (WART-36): unchanged, not used here. `init` options (WART-39): not used.

## Behaviour
**Data (X11):** `tests/fixtures/gen.ts`, seed 42; one series, x = 0..n−1, y = `walk(n)` (WART-30); 10k points for first draw, 1M for redraw; `curve` linear, no markers, no gaps; passed as `Float64Array`s. Container 800×400 CSS px. DPR: the page passes the `?dpr=` value to the export, which sizes the canvas backing store to `800·dpr × 400·dpr` whatever the display, in both `--ci` and `--mac`.

**Build under test:** the `fixtures` test wasm (X15; release profile and wasm-opt, so it measures what ships). The page imports the glue `/packages/conformance/wasm/<pkg>.test.js` directly and default-initialises it with the `.test.wasm` URL; `examples/perf`'s Vite config sets `server.fs.allow` to the repo root. The `perf` job runs `pnpm build:wasm:test` (or downloads the `test-wasm` artifact) first.

**Setup:** for the gpu package, call WART-9's `set_gpu_backend_pref(backend)` on the glue module before the first export call (`?backend=` maps to it, as the playground's `?gpuBackend=` flag does); then `await document.fonts.ready`. Wasm load and GPU device creation happen once per page and are not timed (D9). Each run uses a fresh 800×400 CSS px `<canvas>` in the page.

**Inside both exports:** create a `Handle` on the canvas with the package's renderer (WART-28; GPU via WART-22/24's async constructor, X18) and set the size and `dpr` — untimed. Ingest `x`, `y` as one dataset with spec `{ type: 'line', x: { field: 'x' }, y: { field: 'y' }, series: [{ id: 'a', data: { $data: 0 } }] }` (WART-12 shape). Completion wait: Canvas2D none; WebGPU awaits wgpu's `Queue::on_submitted_work_done`; WebGL2 calls `finish()` on the canvas's `webgl2` context (the one wgpu uses). The handle is freed before returning.

**`line-10k-first`** (canvas; gpu/webgpu; gpu/webgl2): `fixture_bench_line_first_draw` times ingest → `build::<Line>` → `render` → completion wait. 3 warm-up calls, then 20 timed; median.

**`line-1m-redraw`** (gpu/webgpu; gpu/webgl2): `fixture_bench_line_redraw` builds and renders once (untimed, with completion wait), then times one more `render` of the cached scene (no stage 2–7 work) → completion wait. 3 warm-up calls, 20 timed; median.

**Keys (X5):** `line-first-draw-10k:<canvas|gpu-webgpu|gpu-webgl2>:dpr<1|2>`, `line-redraw-1m:<gpu-webgpu|gpu-webgl2>:dpr<1|2>`.

**Budget met (D17)** = every row's median < 16 ms in **Chrome** on a Mac, at both DPRs. Firefox and Safari rows are recorded, not required. A browser without WebGPU (detected in the page: no `navigator.gpu` or a null adapter) records "n/a" for its WebGPU rows. A missing driver or browser gives "not run" rows; `--mac` exits 0 as long as Chrome ran. The implementer runs `--mac` on the Mac they have and names it in the PR; the owner re-runs before closing M2 (D17).

**CI:** speed on CI's software GPU is only a regression guard against `budgets.json` baselines (WART-52). If the WebGPU adapter cannot be obtained on CI, the `gpu-webgpu` keys are omitted with a `::warning::` line (the WebGPU lane is non-gating, T1); all other failures fail the job. `adapterInfo`: `null` on Canvas2D; WebGL2 `UNMASKED_RENDERER_WEBGL` if exposed, else `null`; WebGPU `adapter.info`.

## API
No public API change. The two `fixture_bench_line_*` exports exist only with `--features fixtures`; WART-56's `check-no-fixtures` keeps them out of release `dist/*.wasm` (X15).

## Acceptance criteria
- [ ] `node scripts/perf.mjs --ci` writes all 10 line keys (8 if WebGPU is unavailable, with the warning) into `.budgets/measurements.json`, each a positive number.
- [ ] CI job `perf` runs on every PR and uploads `perf-measurements`.
- [ ] `node scripts/perf.mjs --mac` writes the table in `docs/perf/line.md`; the committed file shows Chrome medians < 16 ms for all 10 rows, plus Firefox and Safari rows, with the machine details.
- [ ] wasm-bindgen-test (`--features canvas,fixtures`, headless Chrome): both exports return a finite positive number for 1,000 points; `fixture_bench_line_redraw` builds once per call (asserted with a build counter under `fixtures`).
- [ ] WART-56's `check-no-fixtures` passes on the release `dist/*.wasm`.
- [ ] All WART-30 and WART-31 snapshots and conformance cases pass with no change to snapshots or tolerances.

## Testing
Playwright Chromium in CI (`--ci`); selenium-webdriver on a Mac (`--mac`). wasm-bindgen-test for the exports. No wall-clock assertion in Vitest or `cargo test` (X5).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] `docs/perf/line.md` notes what was optimised
- [ ] One changeset for `@wasmchart/canvas` and `@wasmchart/gpu`, bump `minor` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`), titled per C2 (`perf(...)`), squash-merged once all required checks are green (D16)

## Decisions
- Q: Hardware for the budgets, and CI's role? → A: A Mac (owner's Apple Silicon Mac for the final numbers) via the committed script, numbers under `docs/perf/`; CI is a regression guard only (repo: docs/decisions.md D17)
- Q: Files, keys, job ownership? → A: `budgets.json` holds limits and baselines (WART-52); measurements are flat `{ key: ms }` in `.budgets/measurements.json` with X5's keys; this ticket owns `examples/perf/`, `scripts/perf.mjs` and the `perf` job; no `docs/perf/ci-baseline.json` (repo: docs/decisions.md X5)
- Q: How are first draw and redraw measured without M4 tickets? → A: `#[cfg(feature = "fixtures")]` exports in the test wasm that render through the renderers and return ms; the X7 hook is not extended (coordinator override; repo: docs/decisions.md X15)
- Q: Which browser must meet 16 ms? → A: Chrome; Firefox and Safari recorded (author, matching the breakdown's WART-35 rule)
- Q: Measurement method? → A: Median of 20 after 3 warm-ups (repo: docs/tickets/WART-52-enforce-size-and-speed-budgets.md)
- Q: Does wasm init count toward first draw? → A: No (repo: docs/decisions.md D9; author)
- Q: How is WebGL2 forced? → A: WART-9's `set_gpu_backend_pref` (repo: docs/decisions.md X18; coordinator override)
- Q: May an M2 ticket depend on M4 tickets? → A: No; WART-36 and WART-39 are not dependencies (coordinator override)
- Q: WebGPU unavailable on CI? → A: Omit those keys with a warning; the WebGPU lane is non-gating (repo: docs/decisions.md T1; author)
- Q: Test data? → A: Shared generator, seed 42 (repo: docs/decisions.md X11)
- Q: What does first draw include? → A: Ingest, build and render with completion wait; handle and renderer creation are untimed (author, per D9)
- Q: Both DPRs under 16 ms? → A: Yes, all rows (junior default)
- Q: `adapterInfo` and p90? → A: As in Behaviour; nearest-rank p90 in ms (junior default)
- Q: Missing drivers or WebGPU on the Mac? → A: Feature detection; "n/a"/"not run" rows; exit 0 if Chrome ran (junior default)
- Q: Job timeout? → A: 15 min, no per-run cap (junior default)
- Q: How is the page built? → A: Workspace package, `vite build` + `vite preview` (junior default)
- Q: Can tolerances or snapshots change for an optimisation? → A: No; revert the optimisation (junior default)
- Q: Merging with numbers from another Mac? → A: Yes, any Mac named in the PR; the owner re-runs before closing M2; a miss on the implementer's Mac is a D12 block (repo: docs/decisions.md D17, D12)
- Q: Must WebGPU be present? → A: No (repo: docs/decisions.md D5)
- Q: GPU renderer assumptions? → A: wgpu stays (repo: docs/decisions.md D11)
- Q: Changeset? → A: Both packages, `minor` (repo: docs/decisions.md X12)
- Q: Dependencies? → A: Every ticket whose deliverable is used (repo: docs/decisions.md T2)
- Q: How are PRs merged? → A: Squash-merge on green from the Linear branch (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12). A budget that cannot be met after reasonable optimisation is such a case: commit the actuals and profile notes in `docs/perf/line.md` and block.

## Notes
- Plan: "Quality budgets", "GPU rendering", M2 done-when.
- Known risk: headless CI WebGPU on software adapters can be flaky (mvp-breakdown "Known risks").

## Grooming log

### Round 1
- B1 keys → X5's `line-first-draw-10k:*`, `line-redraw-1m:*` (repo: docs/decisions.md X5)
- B2 `ci-baseline.json` vs `budgets.json` → no `ci-baseline.json`; WART-52 writes baselines into `budgets.json` (repo: docs/decisions.md X5; (coordinator override))
- B3/B4 redraw and render-completion hooks → `fixture_bench_line_*` exports in the test wasm; X7 hook unchanged; no M4 dependency (repo: docs/decisions.md X15; (coordinator override))
- B5 budget miss or a different Mac → any Mac named in the PR; miss is a D12 block (repo: docs/decisions.md D17, D12)
- B6 shared files with WART-35 → WART-32 owns `examples/perf/`, `perf.mjs`, the `perf` job (repo: docs/decisions.md X5; (coordinator override))
- C1 both DPRs → all rows under 16 ms (junior default)
- C2 `adapterInfo`, `runs` → as in Behaviour (junior default)
- C3 WebGPU unavailable on CI → keys omitted with a warning (repo: docs/decisions.md T1)
- C4 job timeout → 15 min (junior default)
- C5 Firefox/Safari WebGPU → feature detection, "n/a" (junior default)
- C6 page build → workspace package, `vite build` + `vite preview` (junior default)
- C7 changeset → both packages, `minor` (repo: docs/decisions.md X12)
- C8 snapshot changes from optimisations → not allowed; revert (junior default)
- WebGL2 forced via WART-9's `set_gpu_backend_pref` (repo: docs/decisions.md X18; (coordinator override))

### Round 2: READY
