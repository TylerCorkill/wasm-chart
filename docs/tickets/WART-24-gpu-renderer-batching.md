---
id: WART-24
title: "GPU renderer: batching, instance buffers, rect and segment shaders, MSAA"
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-24
depends-on: [WART-4, WART-7, WART-9, WART-10, WART-16, WART-22, WART-56]
---

## Why
`@wasmchart/gpu` exists to draw hundreds of thousands to millions of marks quickly. The renderer groups marks by kind into instance buffers so a chart costs a handful of draw calls regardless of point count, on WebGPU or on WebGL2 when WebGPU is missing, with 4× MSAA for smooth edges. Solved when the committed empty-axes scene fixture draws on both WebGPU and forced WebGL2.

## Scope
**In scope**
- `crates/wasmchart-render/src/gpu/{mod.rs, batch.rs, pipelines.rs, buffers.rs}` behind feature `wgpu`.
- WGSL shaders `crates/wasmchart-render/shaders/{rect.wgsl, segment.wgsl, point.wgsl}`.
- `GpuRenderer` implementing WART-22's `Renderer` trait (X18) with `pub async fn new(canvas: HtmlCanvasElement, pref: BackendPref) -> Result<Self, RenderError>`; `render` stays sync and infallible. One device per chart for now.
- Fixture export `fixture_render_gpu(canvas, scene_json, css_w, css_h, dpr) -> Promise<void>` added to WART-56's `fixtures` feature; it reads the backend preference that `init({ gpu: { backend } })` stores through WART-9's wasm export `set_gpu_backend_pref(pref: &str)` (X18). It caches one `GpuRenderer` per canvas in a thread-local, so buffers are reused across calls.
- WART-22's manual-viewing playground route `?fixture=<name>` also works with the package switch on `gpu`, importing the `gpu.test.js` glue directly; the backend follows the playground's existing WebGL2 option (WART-9). No test uses the route.
- Debug stats: `GpuRenderer::stats() -> FrameStats { draw_calls, instances }`, readable via a `fixtures`-only export `fixture_gpu_stats() -> JsValue` returning `{ drawCalls, instances, backend }` for the last frame of the most recently used renderer (reset each frame; `instances` summed over pipelines).

**Out of scope**
- Line joins, caps other than butt, dashes on Paths and Lines (WART-25): here segments are butt-capped quads and dashes are drawn solid.
- One device for many charts and the shared WebGL2 context (WART-26). Device loss recovery (WART-40).
- The `init()` option itself and `isSupported()` (WART-9 wires `backend` for the gpu package per A4; WART-39 owns the init options API). This ticket only reads the resolved preference.
- Text (DOM label layer, WART-23). Conformance harness (WART-27). Performance budgets (WART-32).

## Behaviour
- **Backend selection** (A4): preference `'auto' | 'webgpu' | 'webgl2'`, default `'auto'`. `auto`: WebGPU adapter if available, else WebGL2. `webgl2`: GL backend only. `webgpu`: WebGPU only; if no adapter, renderer creation fails with `RenderError::WebGpuUnavailable` (surfaced by `init` as a clear rejection, A4). `wgpu::Instance` uses `Backends::BROWSER_WEBGPU | Backends::GL` (mechanism proven in WART-7). `GpuRenderer::backend() -> Backend { WebGpu, WebGl2 }`.
- **Batching**: walk `scene.marks` in order; each maximal run of consecutive same-kind marks is one draw call (draw order preserved). Kinds: `Rect` → rect pipeline; `Path` (via `scene::flatten`) and `Line` → segment pipeline; `Point` → point pipeline. Text skipped.
  - `RectInstance { x, y, w, h: f32, color: u32 }` (RGBA8 packed).
  - `SegmentInstance { ax, ay, bx, by, width: f32, color: u32 }`; a Path of n points gives n−1 instances.
  - `PointInstance { x, y, radius, stroke_width: f32, fill: u32, stroke: u32 }` (A1): a quad of side `2·(radius + stroke_width/2) + 1` px; the fragment shader computes the signed distance to the circle, fills inside, strokes the band `|d − radius| ≤ stroke_width/2`, and discards outside. Never tessellated.
- **Buffers**: one instance buffer per pipeline, reused across frames, grown to the next power of two when too small; a run larger than `limits.max_buffer_size` is split into several draws.
- **Shaders**: a unit quad expanded per instance in the vertex shader; uniforms `{ viewport_css: vec2<f32>, dpr: f32 }`; positions CSS px → NDC. Fragment outputs premultiplied colour.
- **Colour**: Canvas2D blends in sRGB space; to match it, use a non-sRGB surface format (`Bgra8Unorm`/`Rgba8Unorm`) when offered and pass colours unconverted; if only an `*Srgb` format is offered (possible on GL), linearise colours in the shader. Canvas alpha mode premultiplied.
- **MSAA**: 4× multisampled colour target resolved to the surface texture. Background via the clear colour (premultiplied `scene.background`).
- **Size/DPR**: surface configured at `round(w·dpr) × round(h·dpr)`; reconfigured only when that changes. Width or height 0/NaN → skip configure and draw (wgpu panics on zero-size surfaces).
- Line marks with `snap` use `snap_line` on the CPU, as Canvas2D does.

**Implementation details (round 1)**
- **Readback**: in the same task as the render, `drawImage(gpuCanvas)` into a 2D canvas, then `getImageData`. If WebGL2 reads blank, the fixture path only sets `preserveDrawingBuffer: true`.
- **Same-kind runs**: runs are by pipeline (Rect / Segment / Point); Path and Line share the Segment run. Text marks and invalid marks (non-finite coordinates, Path with < 2 points, Point radius ≤ 0) are dropped before grouping. A run split by `max_buffer_size` counts as extra draws. `drawCalls` counts only `draw` calls, not the clear pass. The spec's bound function implements exactly this rule.
- **MSAA**: request 4×; if the format does not support it, fall back to 1× with no error and note it in the PR.
- **Joins**: notches and double-blending at Path vertices are accepted here (WART-25 owns joins).
- **Points**: `style.stroke == None` → `stroke_width = 0`, stroke colour = fill; dash/join/cap ignored; no snapping. Edge AA relies on MSAA with `discard` outside the band (no smoothstep). Rects are not snapped. Snapped Lines use `snap_line` on the CPU. Dashes on Paths and Lines are drawn solid here; dashes (including on Lines) arrive in WART-25.
- **Native tests**: `batch.rs` is device-free with unit tests run by `cargo test -p wasmchart-render --features wgpu` (a step this PR adds to the `rust` CI job) covering runs, packing and splitting.
- **1M-point Path**: in `gpu.spec.ts`, per-test timeout 120 s; time noted in the PR from the owner's Mac (D17).
- **0×0**: the promise resolves, nothing is configured or drawn, stats `{ drawCalls: 0, instances: 0 }`; NaN or ≤ 0 `dpr` counts as a zero size.
- **sRGB surfaces**: exact equality where a non-sRGB format exists; with only an `*Srgb` format, ±1 per channel, noted in the PR.
- **Firefox/WebKit**: same assertions (WebGL2), non-gating (X13), no skips.
- **wgpu**: the version pinned by WART-7, limits `downlevel_webgl2_defaults` with the adapter's `max_buffer_size`. If WART-7's report says to drop wgpu, stop and mark the ticket blocked (D12).
- Colours are straight sRGB, premultiplied in the shader (blend One / OneMinusSrcAlpha); coordinates in CSS px, multiplied by `dpr` in the shader. One `minor` changeset naming both packages (X12).

**Round 2 details**
- **Backend types**: `BackendPref { Auto, WebGpu, WebGl2 }` and `Backend { WebGpu, WebGl2 }` live in `crates/wasmchart-render/src/gpu/mod.rs`, with a parser from the string WART-9's `set_gpu_backend_pref` stores (WART-9's getter is reused if it exists).
- **Preference timing**: read only when a renderer is created for a new canvas; never re-read for a cached canvas. Each backend-preference check runs in a fresh page with a fresh canvas (X9: one backend per page).
- **MSAA check**: `TextureFormatFeatureFlags::MULTISAMPLE_X4` on the surface format; fall back to 1× and note it in the PR; no test asserts the sample count.
- **Errors after construction** (failed `get_current_texture`, lost/outdated surface, timeout): skip the frame and `console.error` once; no panic. Loss recovery is WART-40's.
- **Rejection value**: a JS `Error` whose message is `format!("{err:?}")` (e.g. `WebGpuUnavailable`; `Device("…")`).
- Fixture exports are `#[cfg(all(feature = "fixtures", feature = "gpu"))]`. Same-kind runs merge across dropped Text marks. Lines without `snap` are packed unchanged. The wgpu version is the one WART-7 pinned.

## API
No public API change. `gpu.wasm` grows (WART-10 size report). Fixture exports absent from published builds.

## Acceptance criteria
- [ ] Browser spec `packages/conformance/tests/gpu.spec.ts` on the X15 fixture page (package `gpu`, preference `'auto'`; records the backend as an annotation, T1; scenes passed as JSON through `page.evaluate`): `fixture_gpu_stats().drawCalls` for `empty-axes` ≤ the number of same-kind runs in the scene (computed in the test from the JSON); a scene of 100,000 consecutive Rects gives exactly 1 draw call and `instances === 100000`; a scene of 10,000 consecutive Points gives exactly 1 draw call and `instances === 10000` (both scenes built inline in the spec with a loop, opaque colours).
- [ ] Same spec: at DPR 2 the backing size equals `round(css·2)`, and the device pixel (1, 1) (opaque background, away from every mark) equals `scene.background` exactly.
- [ ] Same spec: rendering WART-16's `tests/fixtures/all-marks.scene.json` succeeds and the centre pixel of the first `Point` in `scene.marks` equals its fill colour (assumed opaque with nothing drawn over its centre; otherwise reported in the PR under D12).
- [ ] With `'auto'`, `backend()` is `WebGpu` in `chromium-webgpu` (when the runner has an adapter; that project is non-gating otherwise, T1) and `WebGl2` in `chromium-webgl2`. In `chromium-webgl2`, after `set_gpu_backend_pref('webgpu')` (the export `init({ gpu: { backend: 'webgpu' } })` calls, A4) the `fixture_render_gpu` promise rejects with an error whose message contains `WebGpuUnavailable`. In `chromium-webgpu`, after `set_gpu_backend_pref('webgl2')` the stats report backend `WebGl2`.
- [ ] Rendering at 0×0 throws nothing.
- [ ] One Path of 1,000,000 points renders without error (time noted in the PR; budgets are WART-32's).

## Testing
Playwright spec `packages/conformance/tests/gpu.spec.ts` on the X15 fixture page, run in the four root Playwright projects `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit` (T1, root `playwright.config.ts` from WART-10); `firefox` and `webkit` are non-gating until WART-51 (X13). The backend follows the project; no new projects. Visual equivalence with SVG comes in WART-27.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Rustdoc describing batching rules and instance layouts
- [ ] Playground route with package `gpu` documented in `examples/playground/README.md`
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: GPU library? → A: wgpu, WebGPU or WebGL2 chosen at runtime; written assuming wgpu stays; re-groomed if the owner drops it after WART-7. (repo: docs/decisions.md D11)
- Q: How is WebGL2 forced? → A: `init({ gpu: { backend: 'auto' | 'webgpu' | 'webgl2' } })`, default `'auto'`; forced `'webgpu'` without WebGPU makes `init` reject. No fixture-only backend argument. (repo: docs/decisions.md A4)
- Q: How is a Point drawn? → A: Instanced quad with an SDF circle in the fragment shader. (repo: docs/decisions.md A1)
- Q: What scene proves it? → A: WART-16's `tests/fixtures/empty-axes.scene.json`; depends on WART-16, not WART-19. (repo: docs/decisions.md A2)
- Q: Is WebGPU required? → A: No. (repo: docs/decisions.md D5)
- Q: GPU compute or worker rendering? → A: Not in the MVP. (repo: docs/decisions.md D14)
- Q: Draw order with batching? → A: Preserved: one draw per run of consecutive same-kind marks. (author)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Where do browser specs live and which projects run them? → A: One root `playwright.config.ts` (WART-10) with exactly four projects; specs under `packages/*/tests/**/*.spec.ts`, `examples/**/tests/**/*.spec.ts` or `tests/browser/**`; no ticket adds projects; specs parametrise over package; the gpu package uses `backend: 'auto'` so the backend follows the project. (repo: docs/decisions.md T1)
- Q: Are Firefox/WebKit failures blocking? → A: Not until WART-51 merges; those jobs run but are non-gating. (repo: docs/decisions.md X13)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Which wasm do browser tests load? → A: The test build `packages/conformance/wasm/{canvas,gpu}.test.wasm` (feature `fixtures`, built by `pnpm build:wasm:test`, from WART-56), loaded by importing its glue on the X15 fixture page. (repo: docs/decisions.md X7, X15)
- Q: Can the backend change at runtime? → A: No; it is fixed for the page, also after loss. (repo: docs/decisions.md X9)
- Q: Async constructor vs sync `render`; how the backend preference reaches Rust (B1, B2)? → A: Async fallible constructor, sync infallible render; preference via WART-9's `set_gpu_backend_pref`; one cached renderer per canvas in the fixture export. (repo: docs/decisions.md X18)
- Q: Where `WebGpuUnavailable` surfaces (B3)? → A: The `fixture_render_gpu` promise rejects with a message containing it. (repo: docs/decisions.md X14, junior default)
- Q: WART-22 dependency (B4)? → A: Added to depends-on. (author)
- Q: Readback and scene feeding (B5)? → A: X15 page with `page.evaluate`; readback via `drawImage` into a 2D canvas in the same task. (author, repo: docs/decisions.md X15)
- Q: Run counting, stats shape, MSAA fallback, joins, Points, native tests, 1M path, 0×0, sRGB tolerance, other browsers, changeset, wgpu version (B6–B8, C1–C11)? → A: As in *Implementation details (round 1)*. (repo: docs/decisions.md X14, junior default)
- Q: Backend preference changes on one page (round 2 B1)? → A: Fresh page and canvas per check; read only at renderer creation. (repo: docs/decisions.md X14, junior default)
- Q: Where are `BackendPref` and `Backend` (round 2 B2)? → A: `crates/wasmchart-render/src/gpu/mod.rs`, parsed from WART-9's stored string. (author)
- Q: Which Point, background pixel, inline scenes, MSAA check, post-construction errors, rejection text, instance asserts (round 2 B3, C1–C6)? → A: As in the acceptance criteria and *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: Changeset? → A: One `minor` changeset naming both packages; supersedes the earlier "no changeset". (repo: docs/decisions.md X12)
- Q: Dashes on Lines? → A: Drawn solid here; WART-25 adds dashes on Lines (phase from the snapped `a`). (author, from WART-25 round 2)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes

## Grooming log

### Round 1
- B1/B2 → X18 (repo)
- B3 → junior guess (junior default)
- B4 → WART-22 added (author)
- B5 → X15 page + `page.evaluate` + readback guess (author)
- B6–B8 → junior guesses (junior default)
- C1–C11 → junior guesses (junior default)

### Round 2
- B1 → fresh page per preference (junior default)
- B2 → types in gpu/mod.rs (author)
- B3, C1–C6 → junior guesses (junior default)
- Global: changeset (X12) replaces "No changeset"
- WART-25 B2: dashes on Lines now arrive in WART-25 (author)

### Round 3: READY
