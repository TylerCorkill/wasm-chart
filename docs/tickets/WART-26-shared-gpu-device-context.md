---
id: WART-26
title: Share one GPU device per page and one WebGL2 context across charts
status: ready
groomed: 2026-12-11, 4 rounds
tracker: https://linear.app/theboiler/issue/WART-26
depends-on: [WART-7, WART-9, WART-10, WART-16, WART-24, WART-56]
---

## Why
Dashboards put many charts on one page. Requesting a WebGPU device per chart is slow and wasteful, and browsers cap live WebGL contexts (often around 16), dropping the oldest. Solved when a page with 30 GPU charts renders on WebGPU and on forced WebGL2 with no lost context.

## Scope
**In scope**
- `crates/wasmchart-render/src/gpu/shared.rs`: a per-page `GpuShared` (thread-local in wasm) holding the `wgpu::Instance`, adapter, device, queue and pipelines.
- WebGPU path: one device; each chart owns its own surface (canvas context) configured with the shared device.
- WebGL2 path: one `OffscreenCanvas` surface with one WebGL2 context; each chart renders into it at its own size, then `transferToImageBitmap()` and the chart canvas's `bitmaprenderer` context `transferFromImageBitmap(bitmap)`.
- A many-charts page `packages/conformance/page/many.html?count=30` on the X15 fixture page (package `gpu`; imports `/packages/conformance/wasm/gpu.test.js` directly; backend `'auto'` unless `?backend=webgl2`, set with `set_gpu_backend_pref`) rendering `tests/fixtures/empty-axes.scene.json` into `count` canvases sized to the scene's own size (640×400 CSS px for `empty-axes`, so the scene is never scaled or cropped), created concurrently with `Promise.all`.
- A `fixtures`-only timing export `fixture_gpu_timings() -> Float64Array` returning the per-chart CPU times of the last frame.

**Out of scope**
- Device-loss / context-loss recovery (WART-40).
- Canvas2D package (no context cap concern there).
- Measuring per-frame copy cost of `transferToImageBitmap` beyond recording it (plan risk; recorded here, budgets in WART-32/52).

## Behaviour
- `GpuShared::get_or_init(pref: BackendPref) -> Future<&GpuShared>` where `pref` is the page-level `init({ gpu: { backend: 'auto' | 'webgpu' | 'webgl2' } })` value (A4, default `'auto'`). The first chart requests adapter/device; concurrent callers await the same future; later charts reuse it. Because the preference is page-level, every chart on a page uses the same backend; there is no per-chart backend and no warning.
- WebGL2: the offscreen surface is resized to each chart's backing size before rendering it (reconfigure only when the size differs from the last render). Charts render sequentially within a frame.
- The chart canvas in WebGL2 mode uses `getContext('bitmaprenderer')`; in WebGPU mode `getContext('webgpu')`. A canvas never gets both.
- Pipelines and shader modules are created once per page and shared.
- Destroying a chart releases its surface/bitmap context only; the shared device lives for the page (consistent with D9's one-instance-per-page rule).
- Zero-size charts skip rendering without resizing the shared surface.

**Implementation details (round 1)**
- **Timing**: CPU-side `performance.now()` around render + both transfers, no GPU wait. A frame = all 30 charts re-rendered sequentially through `fixture_render_gpu`. One untimed warm-up frame first, then 30 timed frames; report the median over those 900 samples (documented in the doc header), plus p95 and the backend per browser.
- **Readback**: an element screenshot of each canvas (scrolled into view), as WART-9 does. Spec at DPR 1; the perf script at DPR 2.
- **Backend availability**: read the backend from the page and run the matching assertions; fail (non-gating for firefox/webkit) if neither backend initialises. No skips.
- **Ordering**: resize → render → submit → `transferToImageBitmap` → `transferFromImageBitmap` is one synchronous section per chart with no `await` inside; no extra queue.
- **Spies**: installed with `page.addInitScript` before wasm loads; only `'webgl2'` calls count. If wgpu probes with another context, take the simplest workaround (D12) and note it in the PR.
- **Shared surface**: a hidden lazily created `<canvas>` passes if wgpu cannot target an `OffscreenCanvas`, as long as the criteria hold (noted in the PR). Follow `docs/spikes/wgpu.md` (WART-7); a contradiction with this ticket is a D12 case.
- **Canvas size**: each render sets the chart canvas's `width`/`height` to the backing size `round(css·dpr)`; resize/DPR changes are WART-37.
- **Perf doc**: table `browser | version | backend | median ms | p95 ms` with a header recording Mac model, OS and date; no threshold (X5).
- Destroy releases only the chart's surface/bitmap context: implemented, not tested. Zero-size chart: skip render and transfer. Pipelines keyed by surface format. `GpuShared` lives for the page lifetime.
- **Changeset**: one `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12).

**Round 2 details**
- **Perf script**: forces WebGL2 in all three browsers; a browser that cannot initialise it gets a row `failed: <reason>` and the script exits non-zero. It checks that `packages/conformance/wasm/gpu.test.wasm` exists (otherwise exits non-zero telling the user to run `pnpm build:wasm:test`), first checks whether something is already listening on port 4174 and, if so, reuses that server; otherwise it starts Vite with the same command as WART-56's `webServer` entry and stops it when done; and launches headless browsers with `deviceScaleFactor: 2`. Root script `perf:webgl2-transfer`.
- **Which assertions**: the WebGPU assertions apply to any project whose backend annotation is `webgpu`; the WebGL2 ones to any project resolving to `webgl2`.
- **Context loss**: the init-script spy that wraps `getContext('webgl2')` also adds a `webglcontextlost` listener on the returned context's canvas; the page records any event.
- **WebGPU proof**: if CI has no adapter, the implementer runs the spec locally in `chromium-webgpu` on a Mac and says so in the PR.
- **Page interface**: `many.html` sets `document.body.dataset.backend` and `window.__manyReady` (a promise); consumers read timings via `window.__many.timings()` (wrapping `fixture_gpu_timings`).
- WART-24's `GpuRenderer`/`fixture_render_gpu` are refactored to take device, queue and pipelines from `GpuShared`; the per-canvas cache stays. With `?backend=webgl2`, `set_gpu_backend_pref('webgl2')` runs before the first render. `fixture_gpu_timings` returns an empty array before any frame; on WebGPU it reports render-only times. Firefox/WebKit spec failures are non-gating (X13), but the perf script still produces their rows.

**Round 3 details**
- **Frames**: `window.__many.frame(): Promise<void>` renders all charts sequentially and resolves when done; the perf script calls it once untimed (warm-up), then 30 times, reading `timings()` after each, for 900 samples. `__manyReady` resolves after the concurrent first render; `frame()` drives every later frame.
- **Statistic**: the median (and p95) of the 900 individual per-chart times.
- **Dependencies**: if any depends-on ticket (including WART-7's spike doc) is not merged at start, leave this ticket blocked with a note (D12).
- The spy counts `getContext('webgl2')` on the HTMLCanvasElement and OffscreenCanvas prototypes; the chart canvases' `bitmaprenderer` calls are not counted. No docs beyond `docs/perf/webgl2-transfer.md` and the changeset.

## API
No public API change.

## Acceptance criteria
- [ ] Browser spec `packages/conformance/tests/many-charts.spec.ts` (package `gpu`, `backend: 'auto'`, backend recorded as an annotation, T1), in `chromium-webgpu`, where the backend resolves to WebGPU: all 30 canvases show `#ffffff` exactly at CSS pixel (1, 1) (background, white) at DPR 1, `navigator.gpu.requestAdapter` and `requestDevice` are each called exactly once (spied in the page).
- [ ] Same spec, in `chromium-webgl2` and in any project where the backend resolves to WebGL2: all 30 canvases show the expected background pixel; `HTMLCanvasElement.prototype.getContext` / `OffscreenCanvas.prototype.getContext` are called with `'webgl2'` exactly once in total; no `webglcontextlost` event fires; the console has no "Too many active WebGL contexts" warning.
- [ ] Measurement (D17, record only, no budget): a committed script `scripts/perf/webgl2-transfer.mjs`, run with `pnpm perf:webgl2-transfer` (Playwright; opens `many.html?count=30&backend=webgl2` so every row measures WebGL2) reports the median per-chart time of render + `transferToImageBitmap` + `transferFromImageBitmap` for 30 charts of 640×400 at DPR 2 over 30 frames, in Playwright's bundled Chromium, Firefox and WebKit on a Mac (WebKit labelled "Playwright WebKit (proxy for Safari)"; the owner re-runs real Safari later); results committed in `docs/perf/webgl2-transfer.md` with machine and date (implementer's Mac noted in the PR until the owner re-runs it).

## Testing
Playwright spec `packages/conformance/tests/many-charts.spec.ts` on the X15 fixture page, run in the four root Playwright projects `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit` (T1, root `playwright.config.ts` from WART-10); `firefox` and `webkit` are non-gating until WART-51 (X13); the backend follows the project; no new projects.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] `docs/perf/webgl2-transfer.md` committed
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Share device/context? → A: WebGPU charts share one device with their own canvas contexts; WebGL2 charts share one offscreen context and hand frames over with `transferToImageBitmap`. (repo: docs/architecture-plan.html, "Many charts per page")
- Q: GPU library? → A: wgpu; re-groom if dropped after WART-7. (repo: docs/decisions.md D11)
- Q: OffscreenCanvas available? → A: Required in the browser baseline. (repo: docs/decisions.md D5)
- Q: Lifetime of shared GPU state? → A: Page lifetime, like the wasm instance. (repo: docs/decisions.md D9)
- Q: How is the backend chosen? → A: Page-level `init({ gpu: { backend } })`, default `'auto'`. (repo: docs/decisions.md A4)
- Q: Where do timing numbers go? → A: Measured on a Mac by a committed script, committed under `docs/perf/`. (repo: docs/decisions.md D17)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Worker rendering? → A: Not in the MVP; everything on the main thread. (repo: docs/decisions.md D14)
- Q: Where do browser specs live and which projects run them? → A: One root `playwright.config.ts` (WART-10) with exactly four projects; specs under `packages/*/tests/**/*.spec.ts`, `examples/**/tests/**/*.spec.ts` or `tests/browser/**`; no ticket adds projects; specs parametrise over package; the gpu package uses `backend: 'auto'` so the backend follows the project. (repo: docs/decisions.md T1)
- Q: Are Firefox/WebKit failures blocking? → A: Not until WART-51 merges; those jobs run but are non-gating. (repo: docs/decisions.md X13)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Which wasm do browser tests load? → A: The test build `packages/conformance/wasm/{canvas,gpu}.test.wasm` (feature `fixtures`, built by `pnpm build:wasm:test`, from WART-56), loaded by importing its `<pkg>.test.js` glue on the X15 fixture page for raw `fixture_*` exports; public-API tests use the page's glue alias and `init({ wasm })` (X7). (repo: docs/decisions.md X7, X15)
- Q: Backend after a device/context loss? → A: Stays the same for the page; never switches WebGPU → WebGL2 at runtime (recovery itself is WART-40). (repo: docs/decisions.md X9)
- Q: Is the perf measurement a budget? → A: No; a note in `docs/perf/`, not a `budgets.json` key, and no wall-clock assertion in tests. (repo: docs/decisions.md X5)
- Q: Which browsers does the perf script drive (B1)? → A: Playwright's bundled Chromium, Firefox and WebKit, WebKit labelled as a Safari proxy; the owner re-runs real Safari later. (repo: docs/decisions.md X14, junior default)
- Q: Where does the many-charts page live and how does it reach raw exports? → A: On the X15 fixture page, importing the test glue directly. (repo: docs/decisions.md X15)
- Q: WART-7 dependency (C5)? → A: Added to depends-on. (author)
- Q: Timing, readback, backend availability, ordering, spies, shared surface, canvas size, perf doc, destroy test, changeset (B2–B4, C1–C4, C6–C10)? → A: As in *Implementation details (round 1)*. (repo: docs/decisions.md X14, junior default)
- Q: Backend, invocation and warm-up of the perf script (round 2 B1–B3)? → A: Forced WebGL2, self-started server and root script, one warm-up frame. (repo: docs/decisions.md X14, junior default)
- Q: WebGPU assertions elsewhere, context-loss detection, local WebGPU proof, page interface (round 2 C1–C4)? → A: As in *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: Changeset? → A: One `minor` changeset naming both packages. (repo: docs/decisions.md X12)
- Q: Which background pixel, and how the scene fits (round 3 B1)? → A: Canvases sized to the scene's own size (640×400), never scaled or cropped; sample CSS (1, 1), white, at DPR 1. (author)
- Q: How the perf script drives frames (round 3 B2)? → A: `window.__many.frame()`. (author, junior default)
- Q: Median definition, first render vs timed frames, unmerged dependencies (round 3 C1–C3)? → A: As in *Round 3 details*. (junior default)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- Plan risk: per-frame copy cost of `transferToImageBitmap` with many charts is unmeasured.
- If wgpu cannot target an `OffscreenCanvas` surface on the GL backend, that is a D12 "cannot be met" case only if no alternative (e.g. a hidden `<canvas>` created lazily) satisfies the criteria.

## Grooming log

### Round 1
- B1 → Playwright WebKit as Safari proxy (junior default)
- B2–B4 → junior guesses (junior default)
- C5 → WART-7 added (author)
- C1–C4, C6–C10 → junior guesses (junior default)
- X15 applied: page and spec moved to packages/conformance

### Round 2
- B1–B3 → junior guesses (junior default)
- C1–C4 → junior guesses (junior default)
- Global: changeset names both packages (X12)
- Coordinator: perf script reuses a server already on 4174, else starts and stops its own (author)

### Round 3
- B1 → canvases at scene size 640×400, sample CSS (1,1) at DPR 1 (author)
- B2 → `__many.frame()` (author)
- C1–C3 → junior guesses (junior default)

### Round 4: READY
