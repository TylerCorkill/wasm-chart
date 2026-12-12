---
id: WART-9
title: Set up the Vite playground with a package switch
status: ready
groomed: 2026-12-11, 7 rounds
tracker: https://linear.app/theboiler/issue/WART-9
depends-on: [WART-7, WART-8, WART-10]
---

## Why
Developers on this project need one page where they can type a chart spec and see it rendered by either package, to compare Canvas2D, WebGPU and WebGL2 side by side as the pipeline grows. The plan's M0 done-when is "the same `createChart` call clears a canvas through Canvas2D, WebGPU and forced WebGL2"; this ticket makes `@wasmchart/gpu`'s `createChart` actually clear through wgpu (A4) and builds the page that shows all three. Solved when the same `createChart(el, {})` clears the canvas on all three backends and switching packages re-renders without a reload.

## Scope
**In scope**
- **GPU wiring (A4).** In `crates/wasmchart-wasm` (feature `gpu`), turn the WART-7 spike code into non-spike exports (the `spike_*` exports stay until WART-24 removes them):
  - `#[wasm_bindgen] pub fn set_gpu_backend_pref(pref: &str)` (X18): stores the GPU backend preference, `"auto"`, `"webgpu"` or `"webgl2"`, in a module-level cell (default `"auto"` if never called; any other string is ignored, since `init` has already validated it). This is the single path by which `init({ gpu: { backend } })` reaches Rust; GPU renderers (here `gpu_handle_new`, later WART-24's renderer) read the stored value and take no backend argument.
  - `#[wasm_bindgen] pub async fn gpu_handle_new(canvas: HtmlCanvasElement) -> Result<Handle, JsError>`: reads the stored preference. The first call on the page creates the shared instance/adapter/device with that preference (one device per page, D9-style; later calls reuse it). `"auto"` = WebGPU if an adapter is available, else WebGL2. `"webgpu"` when no WebGPU adapter exists → reject with `JsError` whose message is exactly `wasmchart: WebGPU is not available (init({ gpu: { backend: "webgpu" } }))` (the single message for this failure; WART-39 owns it and reuses it). `createChart` reports it like any async failure: `console.error('wasmchart:', err)`; the playground shows nothing extra.
  - `Handle` (gpu build) methods `render(&mut self) -> Result<(), JsError>` (clears the full surface to `wasmchart_core::theme::LIGHT_BACKGROUND`, `#ffffff`) and `backend(&self) -> String` (`"webgpu"` or `"webgl2"`).
  - If two canvases on WebGL2 cannot share one device, use whichever route WART-7's `docs/spikes/wgpu.md` proved (offscreen canvas + `transferToImageBitmap`).
- `packages/gpu/src/index.ts`: the `createChart` hook (blank since WART-8) now calls `await gpu_handle_new(canvas)` then `render()`, and sets `canvas.dataset.wasmchartBackend` to `handle.backend()` after the first render. This attribute is an internal hook for tests and the playground, not public API; `chart.backend` arrives in WART-39.
- **Minimal `init({ gpu: { backend } })` in `@wasmchart/gpu` only** (A4), as a wrapper around the shared loader. WART-9 lands before WART-39 (WART-39 depends on WART-9), so this ticket always implements it. `packages/api` and `packages/canvas` are not touched.
  - New internal module `packages/gpu/src/gpu-init.ts` exports `wrapGpuInit(loader)`, which takes the shared `Loader` from `createLoader` and returns `{ init, load }`. This is the unit-test seam; it is not re-exported from the package entry.
  - `packages/gpu/src/index.ts` builds the loader as in WART-5, wraps it, and exports the wrapper's `init` as `init`. `createChartFactory` is given the wrapper's `load`, so the preference is set before any chart hook runs.
  - Types: `export type InitOptions = ApiInitOptions & { gpu?: { backend?: 'webgpu' | 'webgl2' | 'auto' } }`, where `ApiInitOptions` is `@wasmchart/api`'s `InitOptions` imported under that alias. It is exported under the name `InitOptions`, so the `check-dist` export list `{ init, InitOptions, VERSION, createChart, Chart }` (WART-5, WART-8) still holds.
  - Wrapper `init(opts)`: validates `opts.gpu.backend` (an invalid value rejects with `TypeError('wasmchart: init({ gpu: { backend } }) must be "auto", "webgpu" or "webgl2"')`), enforces the "too late" rule for `gpu` itself (rejects with the message in Behaviour once loading has started), stores the value (default `'auto'`), then passes the rest of the options (without `gpu`) to `loader.init`.
  - Wrapper `load()`: calls `loader.load()`; right after the first successful resolve it calls `set_gpu_backend_pref(stored)` exactly once (memoised; later `load()` calls don't call it again) and resolves to the glue exports.
  - `init` does **not** probe for WebGPU; the probe, `isSupported()` and the `init` rejection for an unavailable forced backend arrive in WART-39 (A4). Until then the unavailable-WebGPU error surfaces at chart creation as above. Not in this ticket (left to WART-39): the canvas package's ignore-with-warning behaviour, `isSupported()`, `warnings`.
- Extends `examples/playground/` (created by WART-8): `index.html`, `src/main.ts`, `src/style.css`, `vite.config.ts` (`server.port: 5173`, `strictPort: true`, `optimizeDeps.exclude: ['@wasmchart/canvas', '@wasmchart/gpu']`, otherwise Vite defaults). Playwright reuses WART-8's playground `webServer` entry in the root config; no new server, config or project (T1). No new root script.
- One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12): this PR changes `wasmchart-wasm` (`set_gpu_backend_pref`, `gpu_handle_new`), and a change to that crate counts as changing both packages that ship its wasm, even though only `packages/gpu` TS changes.
- Vitest unit tests in `packages/gpu/tests/init-gpu.test.ts` (X12 path). They import `wrapGpuInit` from `../src/gpu-init.ts` and wrap a loader built with `createLoader` around a fake glue whose `set_gpu_backend_pref` is a `vi.fn()` (and whose `default` resolves), passing `wasm` as an `ArrayBuffer` so nothing is fetched.
- Controls:
  - Renderer radio group `#renderer` with values `canvas`, `gpu`, `gpu-webgl2` (labels: "Canvas2D (@wasmchart/canvas)", "GPU (@wasmchart/gpu)", "GPU, forced WebGL2").
  - Spec `<textarea id="spec">`, monospace, initial value `{}`.
  - Error line `<p id="spec-error">` (empty when valid).
  - Status line `<p id="status">`: `package: <canvas|gpu> · backend: <canvas2d|webgpu|webgl2>` (canvas package always shows `canvas2d`; gpu shows `backend: pending` until the canvas gets its `data-wasmchart-backend` attribute, observed with a `MutationObserver`, then that value).
  - Chart container `<div id="chart">`, 100% width, 400px high.
- URL state: `?renderer=<value>` reflects the current choice and is read on load (default `canvas`, D8).
- Hidden query flag `?gpuBackend=webgpu|webgl2|auto` (no radio, not in `#renderer`): read on load; when present and valid it overrides the backend the renderer value implies (`gpu` → `auto`, `gpu-webgl2` → `webgl2`). An invalid value is ignored. It exists so tests can force `webgpu`; a valid `gpuBackend` always wins over the renderer value, with no special case in the URL rewrite. When the page rewrites the URL it keeps `?renderer` and keeps `gpuBackend` only if it was given; other query parameters are dropped.
- `init` ordering: `@wasmchart/gpu` is imported lazily, only when a gpu renderer is selected. Immediately before the first gpu `createChart`, the page awaits `init({ gpu: { backend } })` with the resolved backend (from `gpuBackend`, else from the renderer value). For `?renderer=canvas` the gpu package is not imported at all, so a later switch to `gpu` uses `auto`. `init` runs first; if it rejects, the page shows the message in `#spec-error`, does not call `createChart`, and leaves the old chart and `#status` untouched.
- The gpu `createChart` hook path creates and appends its canvas synchronously (as in WART-8), so the canvas count is observable before the wasm loads.
- Playwright specs in two files, both run through WART-10's single config (T1): `tests/browser/playground.spec.ts` (no GPU needed; runs in all four projects with no skips: the gpu steps assert only `package: gpu` and the canvas count, which don't depend on the backend) and `tests/browser/gpu-clear.spec.ts` (GPU cases; `chromium-webgpu` and `chromium-webgl2` only, `test.skip` with a comment linking WART-51 in `firefox`/`webkit`). Each spec records the resolved backend as a Playwright annotation (T1).
- Requires WART-7's `docs/spikes/wgpu.md`; if it is missing (WART-7 not merged), this ticket is blocked.

**Out of scope**
- Real chart types, spec validation, error paths (WART-12, WART-30, WART-34). Spec errors here are JSON syntax errors only.
- `chart.destroy()` (WART-36): the page removes the old chart's DOM instead; the leaked handle is acceptable in the playground.
- Public `chart.backend`, `isSupported()`, the canvas package's handling of `gpu` options, `init({ warnings })` (WART-39).
- The GPU renderer proper: batching, shaders, MSAA (WART-24); sharing across 30 charts (WART-26); device loss (WART-40).
- Live resize (WART-37). Saving specs, presets, links beyond `?renderer`. Deploying the playground.

## Behaviour
- Both packages are imported lazily with `import('@wasmchart/canvas')` / `import('@wasmchart/gpu')` (workspace deps `workspace:*`, resolved from their built `dist/`; run `pnpm build` first). WART-8's `examples/playground/package.json` has only `@wasmchart/canvas`; this ticket adds `"@wasmchart/gpu": "workspace:*"` and commits the resulting `pnpm-lock.yaml` change. Each package keeps its own single wasm instance for the page's life (D9), so switching back and forth reuses loaded instances.
- Rapid switching while a chart is still loading just creates a newer chart; stale async renders into removed canvases are tolerated.
- Switching between `canvas` and `gpu`: no page reload. The page calls `container.replaceChildren()` then `createChart(container, spec)` from the selected package, and updates `?renderer` with `history.replaceState`.
- An unknown `?renderer=` value (e.g. `foo`) falls back to `canvas` and the URL is rewritten with `history.replaceState`.
- Switching to or from `gpu-webgl2` (including `gpu-webgl2` → `canvas`): the GPU backend is chosen once per page, so the page calls `location.replace()` with the new `?renderer=` (no extra history entry) and **reloads**. The textarea is not preserved across that reload (it resets to `{}`); on load, before the first chart, the page calls `init({ gpu: { backend: 'webgl2' } })` on `@wasmchart/gpu`. With `?renderer=gpu` it calls `init({ gpu: { backend: 'auto' } })` (or the `gpuBackend` value when given). In every gpu case the page calls `init({ gpu: { backend } })` exactly once, lazily, immediately before the first gpu `createChart`, as in the `init` ordering rule in Scope.
- Spec editing: on `input`, debounce 300 ms, `JSON.parse` the textarea. Valid → clear `#spec-error` and re-render as above. Invalid → show the parse error message in `#spec-error`, keep the last chart.
- Synchronous throws from `createChart` and rejections from `init` are shown in `#spec-error`. Async chart failures (e.g. WebGPU unavailable) are only logged by the SDK with `console.error`; the playground adds nothing.

**GPU edge cases.**
- 0×0 canvas: the gpu hook skips both `gpu_handle_new` and `render`, and sets no `data-wasmchart-backend` attribute (a zero-size surface would fail).
- The gpu `Handle` exists only in the `gpu` feature build (features are mutually exclusive, WART-2), so there is no clash with the canvas `Handle`; it has no JS constructor and is created only by `gpu_handle_new`.
- If WART-7 found that WebGL2 needs the OffscreenCanvas + `transferToImageBitmap` route, the visible canvas uses a `bitmaprenderer` context; that is fine for the screenshot-based pixel checks.
- `data-wasmchart-backend` is set only after a successful first render, so it never appears on a failed chart.
- `init({ gpu })` after loading has started rejects with `Error('wasmchart: init({ gpu }) must be called before the first chart or init() call')`.
- WART-9 merges before WART-39. When WART-39 later changes `init` behaviour (probe, rejection for an unavailable forced backend), WART-39 owns updating this ticket's playground and `gpu-clear.spec.ts` assertions; the criteria here are written against this ticket's minimal `init`.

**Round 2 details (X14)**
- If the first `gpu_handle_new` call fails (for example forced `webgpu` with no adapter), nothing is cached; the next call retries with the stored preference.
- A failed gpu `createChart` leaves `#status` at `backend: pending`.
- After `replaceChildren()`, the old `MutationObserver` is disconnected and a new one is attached to the new canvas.
- On a non-reload switch (`canvas` ↔ `gpu`) the textarea keeps its text and the chart is re-rendered with the current valid spec.
- Pixel checks: `getImageData` for the 2d canvas, element screenshot for gpu canvases.
- `packages/api` and `packages/canvas` source is not changed. The changeset still names both packages (see Round 5 details).

**Round 3 details**
- The page calls `init({ gpu: { backend } })` at most once per page load: a module-level promise holds the first call, and every later gpu `createChart` awaits that same promise.
- Switching to or from `gpu-webgl2` reloads the page as written above (a new page load is the only way to change the backend, since the device is created once per page).

**Round 5 details**
- **Stored value**: the wrapper's stored backend changes only when `opts.gpu?.backend` is given. An `init()` without `gpu` never resets it to `'auto'`; `'auto'` is only the initial value.
- **"Too late"**: the rejection applies to any `init({ gpu })` once loading has started, whether started by an earlier `init()` / `init({ gpu })` (WART-5's `loader.init` starts the load) or by `load()`. So a second `init({ gpu })` is always rejected, even before any chart. An `init()` without `gpu` is never rejected by this rule; it goes to `loader.init` as in WART-5.
- **Playground `init`**: always called, exactly once per page load, lazily, right before the first gpu `createChart`, with the resolved backend: `gpuBackend` when valid, else `webgl2` for `gpu-webgl2`, else `'auto'`. There is no "or nothing" path.
- **Rust test**: a native `#[cfg(test)]` unit test of the preference cell in `crates/wasmchart-wasm` (default, valid values, unknown ignored). `gpu_handle_new` and its error text are covered by Playwright only. If the cell lives behind `cfg(target_arch = "wasm32")`, factor the storage into a plain function the native test can call.
- **Layout vs WART-8**: the WART-9 layout (`#chart`, 100% wide, 400px high) replaces WART-8's 600×300 page. Update WART-8's `canvas-clear.spec.ts` selectors or expected sizes minimally so it still passes, and say so in the PR.
- **Switch sequence (non-reload)**: when switching to gpu, the page awaits `init` first, then calls `container.replaceChildren()` and `createChart`; the old chart stays visible until `init` has resolved. On a switch, `#status` is set to `package: gpu · backend: pending` synchronously, and the observer updates it later.
- **Stale charts**: a gpu `createChart` that finishes after a newer chart replaced it only touches its own detached canvas and never updates `#status` (its observer was disconnected).
- **Spec on switch**: a renderer switch re-renders with the last valid spec, not invalid text in the textarea.
- The `spike_*` exports and spike code stay as they are, except where the non-spike code is factored out of them.
- WART-5, WART-7, WART-8 and WART-10 are merged and `docs/spikes/wgpu.md` exists before starting; if the doc is missing, this ticket is blocked.
- The PR body carries the Playwright pixel readouts and backend annotations.

**Round 6 details**
- **`InitOptions` in `dist`**: `ApiInitOptions` is brought in with `import type { InitOptions as ApiInitOptions } from '@wasmchart/api'`. WART-3's tsup config (`dts: { resolve: ['@wasmchart/api'] }`) inlines it, so `dist/index.d.ts` contains no `@wasmchart/api` string and `check:dist` passes unchanged. If the string does survive, that is a build-config bug: fix it in the tsup config. Do not copy the type structurally, and do not loosen `check-dist.mjs`.

## API
- `@wasmchart/gpu`: `createChart` now draws (clears) instead of leaving a blank canvas. Signature unchanged.
- `@wasmchart/gpu`: `export type InitOptions = ApiInitOptions & { gpu?: { backend?: 'webgpu' | 'webgl2' | 'auto' } }` (A4), exported as `InitOptions`; `init(options?: InitOptions): Promise<void>` is the wrapper's. `@wasmchart/api` and `@wasmchart/canvas` APIs are unchanged.
- Internal: `data-wasmchart-backend` attribute on the chart canvas (gpu package).
- `gpu.wasm` grows by the non-spike wrapper code only (wgpu is already in it since WART-7). `canvas.wasm` unchanged.

## Acceptance criteria
- [ ] `pnpm build && pnpm --filter wasmchart-playground dev` serves the page at `http://localhost:5173/`.
- [ ] `gpu-clear.spec.ts`, Playwright project `chromium-webgpu` (WART-10): `/?renderer=gpu` → the canvas gets `data-wasmchart-backend="webgpu"` (Playwright auto-wait, default timeout; no wall-clock assertion, X5), `#status` contains `backend: webgpu`, and the centre pixel of a Playwright element screenshot of the canvas is within ±2 per channel of rgb(255,255,255).
- [ ] Same spec: `/?renderer=gpu-webgl2` → `data-wasmchart-backend="webgl2"`, centre pixel white as above.
- [ ] Same spec, project `chromium-webgl2` (WebGPU disabled): `/?renderer=gpu` → `data-wasmchart-backend="webgl2"` (auto falls back), centre pixel white.
- [ ] `gpu-clear.spec.ts`, project `chromium-webgl2` only (skipped in `chromium-webgpu`, where WebGPU exists): load `/?renderer=gpu&gpuBackend=webgpu`, so the page calls `init({ gpu: { backend: 'webgpu' } })` (resolves: validate-and-store only) then `createChart`; assert a `console.error` whose text starts with `wasmchart:` and contains `wasmchart: WebGPU is not available (init({ gpu: { backend: "webgpu" } }))`, and `#status` stays `backend: pending`.
- [ ] Vitest (`packages/gpu/tests/init-gpu.test.ts`): `init({ gpu: { backend: 'metal' } })` rejects with the `TypeError` above (gpu package).
- [ ] `playground.spec.ts` (all four projects, no skips): load `/?renderer=canvas`, assert centre pixel white (via `centrePixel` imported from WART-8's `tests/browser/helpers/pixels.ts`); register `page.on('framenavigated')`; click the `gpu` radio; assert no main-frame navigation, `#status` contains `package: gpu`, and `expect(page.locator('#chart canvas')).toHaveCount(1)` (in `firefox` and `webkit` these two are the only gpu assertions; no backend or pixel checks there); click `canvas`; centre pixel white again, still no navigation.
- [ ] `playground.spec.ts`: tag the current canvas with a `data-test-old` attribute via `evaluate`; type `{ "a": 1` into `#spec`; `#spec-error` becomes non-empty (only non-emptiness is asserted; the parse message differs per engine) and the tagged canvas is still present; complete to `{ "a": 1 }`; `#spec-error` becomes empty and the canvas in `#chart` has no `data-test-old` attribute. Waits use Playwright auto-wait, never fixed times (X5).
- [ ] `playground.spec.ts`: `/?renderer=foo` checks `canvas` and the URL becomes `?renderer=canvas`.
- [ ] The value passed to `init` reaches Rust: tests in `packages/gpu/tests/init-gpu.test.ts` (via `wrapGpuInit` and the fake glue) assert that after `init({ gpu: { backend: 'webgl2' } })` and two `load()` calls, `set_gpu_backend_pref` was called exactly once, with `'webgl2'`; with no `gpu` option it is called once with `'auto'`; and `init({ gpu: { backend: 'webgpu' } })` after the first `load()` has started rejects with the "too late" `Error` and leaves the stored value unchanged. End to end, `gpu-clear.spec.ts`'s `?renderer=gpu-webgl2` case (`data-wasmchart-backend="webgl2"` in `chromium-webgpu`) shows the preference took effect.
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` exists (X12).
- [ ] `cargo test -p wasmchart-wasm --features gpu` passes, including a native `#[cfg(test)]` test of the preference cell: the default is `"auto"`; `"webgpu"`, `"webgl2"` and `"auto"` are each stored; an unknown string such as `"metal"` is ignored and leaves the previous value.
- [ ] Vitest (`packages/gpu/tests/init-gpu.test.ts`): `init({ gpu: { backend: 'webgl2' } })` then `init()` leaves the stored value `'webgl2'` (the second call is not a `gpu` call, so it neither resets nor is rejected); `init()` then `init({ gpu: { backend: 'webgl2' } })` rejects with the "too late" `Error`.
- [ ] WART-8's `canvas-clear.spec.ts` still passes against the new page layout.
- [ ] Loading `/?renderer=gpu` checks the `gpu` radio; no query checks `canvas`.
- [ ] `pnpm check:dist` passes with the gpu `InitOptions` intersection: `packages/gpu/dist/index.d.ts` contains no `@wasmchart/api` string and the export list is unchanged.
- [ ] `pnpm check:ssr` still passes (gpu wiring adds no top-level browser access).

## Testing
Playwright through WART-10's root config and its four projects (T1). `playground.spec.ts` runs everywhere; `gpu-clear.spec.ts` runs in the two Chromium projects and is `test.skip` (linking WART-51) in `firefox`/`webkit`, which are non-gating until WART-51 (X13). `chromium-webgpu` is non-gating while the runner has no adapter (T1). Manual check in desktop Chrome; a screenshot of the three renderers is optional. The PR body carries the Playwright pixel readouts and the resolved-backend annotations from each project instead.

## Definition of done
- [ ] Acceptance criteria pass locally and in CI.
- [ ] `examples/playground/README.md` (≤10 lines): run `pnpm build` first, then `pnpm --filter wasmchart-playground dev`; what each control does.
- [ ] PR opened from the branch Linear names for this issue (`gitBranchName`) and squash-merged once all required checks are green; no PR waits for the owner (D16).

## Decisions
- Q: One wasm instance per page, never reset? → A: Yes. (repo: docs/decisions.md D9)
- Q: Default package in examples? → A: `@wasmchart/canvas`, so the playground defaults to `canvas`. (repo: docs/decisions.md D8)
- Q: WebGPU required? → A: No; WebGL2 fallback, hence the forced-WebGL2 option. (repo: docs/decisions.md D5)
- Q: Which ticket wires `@wasmchart/gpu`'s `createChart` to the wgpu clear? → A: This one; it depends on WART-7. (repo: docs/decisions.md A4)
- Q: How is WebGL2 forced? → A: `init({ gpu: { backend: 'auto' | 'webgpu' | 'webgl2' } })`, default `'auto'`; forced `'webgpu'` without WebGPU makes `init`/chart creation fail with a clear error. If WART-39 hasn't landed, implement just enough of it in the gpu package for the playground and note it in the PR. (repo: docs/decisions.md A4)
- Q: How does the page learn the resolved backend before `chart.backend` (WART-39) exists? → A: Internal `data-wasmchart-backend` attribute on the canvas. (author)
- Q: Which background colour? → A: Light preset `#ffffff`. (repo: docs/decisions.md P6, P7)
- Q: Which browsers run these tests? → A: Chromium, Firefox and WebKit in CI (D20); GPU assertions only in the Chromium lanes for now. (repo: docs/decisions.md D20)
- Q: Where does the forced-WebGPU-unavailable failure show? → A: Only as the SDK's `console.error` with the `wasmchart:` prefix; the test asserts that; the playground shows nothing extra. (author)
- Q: Which message, and does `init` probe? → A: One message, owned by WART-39 per A4: `wasmchart: WebGPU is not available (init({ gpu: { backend: "webgpu" } }))`; `init` only validates and stores until WART-39 adds the probe and rejection. (author; repo: docs/decisions.md A4)
- Q: Does this need CI's Playwright projects? → A: Yes; WART-10 added to `depends-on` (and to docs/mvp-breakdown.md). (author)
- Q: Test split and browsers? → A: `playground.spec.ts` in all projects; `gpu-clear.spec.ts` Chromium only. (author; repo: docs/decisions.md D20)
- Q: How does the status learn the backend? → A: `MutationObserver` on the attribute; `backend: pending` until set. (author)
- Q: What if WART-7's doc is missing? → A: This ticket is blocked. (author)
- Q: Unknown `?renderer=`? → A: Fall back to `canvas` and rewrite the URL. (junior default)
- Q: Is the spec kept across the WebGL2 reload? → A: No, it resets to `{}`. (junior default)
- Q: How to reload, and does leaving `gpu-webgl2` reload? → A: `location.replace` with the new query; yes. (junior default)
- Q: `vite.config.ts` contents and server? → A: Port 5173, `strictPort`, exclude `@wasmchart/*` from `optimizeDeps`; reuse WART-8's `webServer` entry. (junior default; repo: docs/decisions.md T1)
- Q: GPU `Handle` vs canvas `Handle`? → A: Separate feature builds; the gpu `Handle` has no constructor. (junior default)
- Q: 0×0 canvas on gpu? → A: Skip `gpu_handle_new` and render; no attribute. (junior default)
- Q: OffscreenCanvas route acceptable? → A: Yes; if the WART-7 doc is missing, this ticket is blocked. (junior default)
- Q: Message when `init({ gpu })` comes too late? → A: `wasmchart: init({ gpu }) must be called before the first chart or init() call`. (junior default)
- Q: How to tell whether WART-39 has landed? → A: Superseded in round 3: WART-9 lands first and always implements the minimal init. (author)
- Q: How to assert a new canvas, and what is shown on parse errors? → A: Tag the old canvas via `evaluate`; assert only non-empty error text. (junior default)
- Q: README and root script? → A: README says `pnpm build` first; no new root script. (junior default)
- Q: Changesets and unit test paths? → A: Superseded in round 5: one `minor` changeset naming both packages; unit tests in `packages/gpu/tests/`. (repo: docs/decisions.md X12)
- Q: Playwright projects and config? → A: WART-10's single config with four projects; GPU spec only in the Chromium ones; no wall-clock waits. (repo: docs/decisions.md T1, X5, X13)
- Q: Round 1 assumptions (WART-5/WART-7 merged first; first-call-wins device; stale renders tolerated; attribute only after success; canvas status `canvas2d`; screenshot-based pixel check; Firefox/WebKit GPU specs skipped)? → A: Correct as stated. (author)
- Q: How does a Playwright test force `webgpu`? → A: Hidden query flag `?gpuBackend=webgpu|webgl2|auto`, read before the first gpu `createChart` and passed to `init({ gpu: { backend } })`; no new radio. The test lives in `gpu-clear.spec.ts` and loads `?renderer=gpu&gpuBackend=webgpu`. (author)
- Q: Does `playground.spec.ts` run in all four projects? → A: Yes, with no skips. (junior default)
- Q: How is the centre pixel read? → A: `getImageData` for 2d, element screenshot for gpu. (junior default)
- Q: Does a failed first `gpu_handle_new` stick? → A: No; nothing cached, next call retries. (junior default)
- Q: Minimal init if WART-39 landed? → A: Superseded in round 3: WART-39 depends on WART-9 and owns updating WART-9's playground and spec assertions when it changes `init`. (author)
- Q: Changeset packages? → A: Superseded in round 5: both packages, because `wasmchart-wasm` changes (X12). (author)
- Q: Where is `init` called in the playground? → A: Gpu imported lazily; `init` awaited right before the first gpu `createChart`. (junior default)
- Q: Round 2 assumptions (WART-7/8/10 present else blocked; failed gpu chart leaves `pending`; observer re-attached; textarea kept; only `?renderer` as URL state)? → A: Correct, except `gpuBackend` is kept when given. (author)
- Q: How does the `init` backend preference reach Rust? → A: Through a wasm export `set_gpu_backend_pref(pref: &str)` added here; `init` (via the loader) calls it after load; renderers, including `gpu_handle_new`, read it and take no backend argument. (repo: docs/decisions.md X18)
- Q: Order relative to WART-39? → A: WART-9 lands first; WART-39 depends on it and updates this ticket's playground and `gpu-clear.spec.ts` assertions when it changes `init` behaviour. Criteria here stay against the minimal init. (author)
- Q: Pixel helper for the canvas check? → A: `centrePixel` from WART-8's `tests/browser/helpers/pixels.ts`. (author)
- Q: How does the playground depend on `@wasmchart/gpu`? → A: Add `"@wasmchart/gpu": "workspace:*"` to its `package.json`; commit the lockfile change. (author)
- Q: Screenshot in the PR? → A: Optional; the PR carries the pixel readouts and backend annotations. (author)
- Q: Reload rule and number of `init` calls? → A: Reload rule as written; `init` at most once per page load via a module-level promise. (junior default)
- Q: Where does the gpu `init` option live without touching `packages/api`? → A: Option (b): a wrapper in `packages/gpu/src/gpu-init.ts` (`wrapGpuInit(loader)`) around the shared loader; `InitOptions = ApiInitOptions & { gpu?: … }` exported as `InitOptions`; the wrapper enforces the too-late rule and calls `set_gpu_backend_pref` once, memoised, after the first `loader.load()` resolves; changeset superseded in round 5 (both packages). (author)
- Q: Does `gpuBackend` always override, URL rewrite included? → A: Yes; no special case. (author)
- Q: Order of `init` and `createChart` in the playground, and what if `init` rejects? → A: `init` first; on rejection show the message in `#spec-error`, leave the old chart and `#status`. (author)
- Q: Gpu steps of `playground.spec.ts` in firefox/webkit? → A: Only `toHaveCount(1)` and `package: gpu`; the gpu hook creates its canvas synchronously. (author)
- Q: Who merges, and how? → A: The implementer opens a PR from the Linear branch and squash-merges it on green; the owner may review after merge. (repo: docs/decisions.md D16)
- Q: Does a later `init()` without `gpu` reset the stored backend, and when is `init({ gpu })` too late (round 5 C1)? → A: The value changes only when `opts.gpu?.backend` is given; `init()` without `gpu` never resets it. Any `init({ gpu })` after an earlier `init()` or `load()` has started the load is rejected. (junior default)
- Q: Does the playground always call `init` before the first gpu chart (round 5 C2)? → A: Yes, once, lazily, with the resolved backend (`'auto'` for `gpu` without `gpuBackend`). (junior default)
- Q: Rust tests for the preference cell (round 5 C3)? → A: A small native `#[cfg(test)]` test (default, valid values, unknown ignored); the rest via Playwright. (junior default)
- Q: WART-8's layout and `canvas-clear.spec.ts` (round 5 C4)? → A: The WART-9 layout replaces WART-8's; update `canvas-clear.spec.ts` minimally so it still passes; mention it in the PR. (junior default)
- Q: Which packages does the changeset name? → A: Both `@wasmchart/canvas` and `@wasmchart/gpu`, `minor`, because this PR changes `wasmchart-wasm`. (author; repo: docs/decisions.md X12)
- Q: Round 5 assumptions (WART-5/7/8/10 merged; init before replaceChildren on switch; stale charts don't touch `#status`; synchronous `pending`; last valid spec on switch; spike code untouched; PR readouts)? → A: Correct as stated; the "gpu only" changeset assumption is corrected to both packages. (author)
- Q: Does the gpu `InitOptions` intersection pass `check:dist` (round 6 B1)? → A: Yes: `import type` from `@wasmchart/api`, inlined by tsup `dts.resolve`. If `@wasmchart/api` survives in `dist/index.d.ts`, fix the tsup config; never copy the type structurally or loosen `check-dist`. Acceptance criterion added. (author)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (repo: docs/decisions.md D12)

## Notes
- Plan: Workspace tree (`examples/playground/  # Vite app, live spec editor`) and M0 done-when.
- WART-7's `docs/spikes/wgpu.md` describes backend selection and the WebGL2 sharing route to reuse.
- WART-39 later moves `gpu` into the shared `InitOptions` in @wasmchart/api and replaces the too-late rejection with warning W041. This ticket's own PR leaves @wasmchart/api untouched.

## Grooming log

### Round 1
- B1 where the forced-WebGPU failure shows → (c) console.error asserted; no extra UI. (author)
- B2 message and init behaviour → single WART-39-owned message; init validate-and-store only. (author, A4)
- B3 CI dependency → WART-10 added to depends-on and mvp-breakdown. (author)
- B4 test split → two files, GPU cases Chromium-only. (author)
- B5 backend status → MutationObserver, `backend: pending`. (author)
- C1 unknown renderer → fall back to canvas, rewrite URL. (junior default)
- C2 spec across reload → not kept. (junior default)
- C3 reload method → `location.replace`; leaving gpu-webgl2 reloads. (junior default)
- C4 vite config → port 5173 strict, exclude `@wasmchart/*`, reuse WART-8 webServer. (junior default)
- C5 gpu Handle → separate build, no constructor. (junior default)
- C6 0×0 on gpu → skip, no attribute. (junior default)
- C7 offscreen route → acceptable; blocked if the WART-7 doc is missing. (junior default)
- C8 late `init({ gpu })` message → as written in Behaviour. (junior default)
- C9 detecting WART-39 → check `InitOptions.gpu`. (junior default)
- C10 new-canvas check → `data-` tag via `evaluate`; non-empty error only. (junior default)
- C11 README/root script → `pnpm build` first; no root script. (junior default)
- Post-round: aligned with T1 (`chromium-webgl2` project, single config), X5, X12, X13. (repo)

### Round 2
- B1 forcing webgpu in tests → hidden `?gpuBackend=` flag; test in `gpu-clear.spec.ts` via `?renderer=gpu&gpuBackend=webgpu`. (author)
- B2 playground.spec.ts projects → all four, no skips. (junior default)
- C1 pixel reading → getImageData for 2d, screenshot for gpu. (junior default)
- C2 failed first device creation → not cached. (junior default)
- C3 WART-39 already landed → add nothing, note in PR. (junior default)
- C4 changeset → gpu only. (junior default)
- C5 init ordering → lazy gpu import, init before first gpu chart. (junior default)
- Assumptions → confirmed; URL keeps `gpuBackend` when given. (author)

- X18 (coordinator addition) → `set_gpu_backend_pref(pref: &str)` export added to Scope; `gpu_handle_new` drops its `backend` argument and reads the stored preference; acceptance criterion that the `init` value reaches it. (repo: docs/decisions.md X18)

### Round 3
- B1 WART-39 ordering → WART-9 first; WART-39 depends on it and updates WART-9's assertions later; minimal init is unconditional here. (author)
- C1 pixel helper → `centrePixel` from WART-8's helper. (author)
- C2 gpu dependency → `workspace:*`, lockfile committed. (author)
- C3 screenshot → optional; readouts and annotations in the PR. (author)
- C4 reload rule → as written. (junior default)
- C5 init count → once per page load via module-level promise. (junior default)

### Round 4
- B1 init wrapper → option (b): `wrapGpuInit` in `packages/gpu/src/gpu-init.ts`; `InitOptions` intersection type; too-late rule and memoised `set_gpu_backend_pref` in the wrapper; api/canvas untouched; changeset gpu only; Scope, API and unit-test seam updated. (author)
- C1 `gpuBackend` override → always wins, no URL special case. (author)
- C2 init failure in playground → `#spec-error`, old chart and status kept. (author)
- C3 firefox/webkit gpu steps → `toHaveCount(1)` and `package: gpu` only; canvas created synchronously. (author)

### Round 5
- C1 stored value / too-late rule → value changes only when `gpu.backend` given; any `init({ gpu })` after the load started is rejected. (junior default)
- C2 playground `init` → always once, lazily, with the resolved backend; "or nothing" removed. (junior default)
- C3 Rust tests → native test of the preference cell. (junior default)
- C4 WART-8 layout → replaced; `canvas-clear.spec.ts` updated minimally. (junior default)
- Changeset → corrected to one `minor` changeset naming both packages (X12), since `wasmchart-wasm` changes. (author)
- Notes → WART-39 later moves `gpu` into the shared `InitOptions` and replaces the too-late rejection with W041. (author)
- Assumptions → confirmed and written into Round 5 details. (author)

### Round 6
- B1 `InitOptions` in dist → `import type`, inlined by tsup `dts.resolve`; a surviving string is a tsup-config bug to fix; criterion `pnpm check:dist` passes with the intersection. (author)

### Round 7: READY
