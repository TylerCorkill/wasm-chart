---
id: WART-22
title: Add Canvas2D renderer
status: ready
groomed: 2026-12-11, 6 rounds
tracker: https://linear.app/theboiler/issue/WART-22
depends-on: [WART-4, WART-8, WART-9, WART-10, WART-16, WART-56]
---

## Why
`@wasmchart/canvas` draws every chart through Canvas2D. The renderer must draw any Scene's shapes and stay sharp at any device pixel ratio (phones at DPR 3, laptops at 2). Solved when the committed empty-axes scene fixture renders in the playground and its 1 px axis lines are crisp at DPR 1, 2 and 3.

## Scope
**In scope**
- `crates/wasmchart-render/src/canvas.rs` behind feature `canvas` (web-sys `HtmlCanvasElement`, `CanvasRenderingContext2d`): `CanvasRenderer` implementing `Renderer`.
- `Renderer` trait and `RenderError { NoContext, WebGpuUnavailable, Device(String) }` in `crates/wasmchart-render/src/lib.rs`: this ticket owns them (X18); WART-21 and WART-24 use them unchanged.
- WART-8's `canvas2d::clear` and `Handle` path stay untouched until WART-28 wires `createChart` to the renderers (X18); `CanvasRenderer` is reached only through the fixture export here.
- Export `fixture_render_canvas2d` added to the `fixtures` feature of `wasmchart-wasm` (feature and `pnpm build:wasm:test` from WART-56; never in published builds).
- Playground route `?fixture=<name>` in `examples/playground` (WART-9), **for manual viewing** (no pixel test uses it; WART-23 adds a label-presence check on it): with the package switch on `canvas` it imports the glue `/packages/conformance/wasm/canvas.test.js` directly (X15 style, not through `init({ wasm })`, so no WART-5 import), creates `<canvas id="fixture-canvas">` styled 640×400 CSS px, and calls `fixture_render_canvas2d` with `tests/fixtures/<name>.scene.json` and `window.devicePixelRatio`. Only `renderer=canvas` renders, including a missing `renderer` (default) and an unknown value (fallback). With `renderer=gpu` or `renderer=gpu-webgl2` it shows the text `fixture route supports renderer=canvas only` and renders nothing. An unknown name or a load failure also shows a text message and renders nothing. With `fixture` set, the fixture canvas replaces the normal chart area and the page calls neither `init` nor `createChart` (Round 5 details). Its Vite config allows reading from the repo root (`server.fs.allow`).

**Out of scope**
- Text: Text marks are skipped; the DOM label layer draws them (WART-23).
- Auto-resize and DPR-change listeners (WART-37); this renders at the size/DPR it is given.
- Conformance harness (WART-27). GPU renderer (WART-24).
- A public low-level render API (declined, D13): the fixture export is never in published builds.

## Behaviour
```rust
pub trait Renderer { fn render(&mut self, scene: &Scene, size: Size, dpr: f32); }
pub struct CanvasRenderer { canvas: HtmlCanvasElement, ctx: CanvasRenderingContext2d, backing: (u32, u32) }
impl CanvasRenderer { pub fn new(canvas: HtmlCanvasElement) -> Result<Self, RenderError>; }
```
- **Backing store**: `width = round(size.w · dpr)`, `height = round(size.h · dpr)`; set only when changed (setting clears the canvas). The CSS size is the caller's job.
- `ctx.setTransform(dpr, 0, 0, dpr, 0, 0)`, then fill the whole canvas with `scene.background`.
- Rect → `fillRect`. Path → one `beginPath`/`moveTo`/`lineTo…`/`stroke` over `scene::flatten(pts, curve)`, with `lineWidth`, `lineJoin`, `lineCap`, `miterLimit = 4`, `setLineDash(pattern)`, `lineDashOffset`. Line → `snap_line(a, b, width, dpr)` when `stroke.snap`, then stroke (dash reset to `[]` when none).
- **Point** (A1) → `beginPath(); arc(at.x, at.y, radius, 0, 2π); fill()` with `style.fill`, then `stroke()` if `style.stroke` is set. Never drawn as a polyline.
- Colours as `rgba(r,g,b,a/255)` strings, cached per distinct colour per frame.
- Skips Text marks, Paths with < 2 points, Points with radius ≤ 0, non-finite marks.
- `size.w` or `size.h` ≤ 0 or NaN, or `dpr` ≤ 0: backing set to 0×0, nothing drawn, no panic, no error.
- `getContext('2d')` returning null → `RenderError::NoContext`.
- **Fixture export**: `#[wasm_bindgen] pub fn fixture_render_canvas2d(canvas: HtmlCanvasElement, scene_json: &str, css_w: f32, css_h: f32, dpr: f32) -> Result<(), JsError>`.

Applies to Canvas2D only.

**Implementation details (round 1)**
- **Pixel locations**: the page fetches `/tests/fixtures/empty-axes.scene.json` at run time from the X15 fixture page server (`server.fs.allow` = repo root, X15; no config change) and picks Lines by stroke colour, so it keeps working after WART-19 regenerates the fixture: the axis is the horizontal Line with stroke `#8c959f` and the largest y; the middle gridline is the middle one (by y) of the horizontal Lines with stroke `#e6e8eb`; tick marks are the vertical Lines with stroke `#8c959f`, and the sample x is the midpoint between the first two of them (by x). Both lines are sampled at their topmost device row. The rows directly above and below the band must equal the background `#ffffff` exactly. At DPR 1.5 nothing else overlaps the axis band.
- **Point check**: the first Point with `style.stroke == null` and fill alpha 255, sampled at `round(at·dpr)` at DPR 1. If WART-16's fixture has none, add one to the fixture in this PR and re-accept the snapshots that render it.
- **1,000,000-point Path**: built in the page from the X11 generator (`tests/fixtures/gen.ts`, imported through Vite) as a sine-like polyline within 640×400; per-test timeout 120 s; elapsed time printed as a Playwright annotation for the PR.
- **Export cfg**: `#[cfg(all(feature = "fixtures", feature = "canvas"))]`, so it is absent from `gpu.test.wasm`.
- **Background**: reset the transform to identity, fill `0, 0, canvas.width, canvas.height`, then set the dpr transform.
- **Per-mark state**: every stroke sets all stroke properties (dash `[]` and offset 0 when absent); strokes with width ≤ 0 or non-finite are skipped; snapping applies only to horizontal/vertical Lines with `snap`, and dashes still apply.
- **Errors**: invalid or empty JSON in the fixture export → `Err(JsError)`; `render` uses its `size` argument and ignores `scene.size`. NaN or non-positive size sets a 0×0 backing store and returns.
- **Colour strings** `rgba(r,g,b,a/255)`, cached per `render` call. Points: fill, then stroke with the stroke's width, colour, dash, join and cap, unsnapped.
- One `minor` changeset naming both packages (X12: the render and wasm crates change); no size gate before WART-52, only WART-10's report.

**Round 2 details**
- **Rects**: `fillRect(x, y, w, h)` unsnapped; negative w/h passed straight through.
- **`RenderError`**: derives `Debug, Clone, PartialEq, Eq`; hand-written `Display` (`no 2d context`, `WebGPU unavailable`, the `Device` string) and `std::error::Error`, no thiserror. The fixture export maps errors with `JsError::new(&err.to_string())`.
- **Context**: `getContext("2d")` with no options.
- **Fixture export**: builds a new `CanvasRenderer` per call (the changed-only backing logic is not exercised in the browser).
- **Playground route**: `?fixture=<name>&renderer=canvas` (WART-9's renderer switch), scene from `tests/fixtures/<name>.scene.json`. The README says to run `pnpm build:wasm:test` first; a failed import shows `fixture build missing: run pnpm build:wasm:test`.
- Colours are straight RGBA; at alpha 255 `getImageData` returns exact values. The Point pixel test runs at DPR 1 only. The spec is canvas-only and runs in all four projects.

**Round 3 details**
- **DPR 1.5**: `snap_line` (WART-16) already returns a width of `max(1, round(w·dpr))/dpr` with the line aligned to whole device pixels; this ticket calls it and does not change it. A failure caused there follows *If something unforeseen comes up*.
- **Point fixture gap**: a missing opaque unstroked Point is added to `all-marks.scene.json` only; the affected snapshots are re-accepted in this PR and flagged in the PR description; no separate approval.
- Dash `[]` is `setLineDash(&[])`. Non-finite marks are skipped whole. The README documents `?fixture=<name>&renderer=canvas`. Chromium failures block the merge; Firefox/WebKit do not (X13). WART-16's types, `flatten`, `snap_line`, fixtures and `gen.ts` must exist before starting.

**Round 4 details**
- **Covered Point**: if a later mark covers the chosen Point's centre in `all-marks.scene.json`, append a new opaque unstroked Point in an empty area, re-accept the snapshots, and flag it in the PR.
- **1M-point test**: runs in all four projects with no skip (firefox/webkit non-gating, X13); points are `y = 200 + 150·sin(x·k)` plus normal noise with σ = 1 px from `gen.ts`, seed 42.
- The cfg `all(feature = "fixtures", feature = "canvas")` relies on WART-56's features. The fixture export uses WART-16's `Scene::from_json`; empty/invalid input → `Err(JsError)`. A canvas already holding another context type gives `NoContext` (not exercised). No native Rust tests are required. The changeset is one `minor` entry naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12).

**Round 5 details**
- **Route renderer values (C1)**: only `renderer=canvas` renders the fixture; a missing `renderer` and an unknown value count as `canvas`. `gpu` and `gpu-webgl2` show the text `fixture route supports renderer=canvas only` and render nothing.
- **Fixture mode (C2)**: when `?fixture=` is present, the fixture canvas `#fixture-canvas` replaces the normal chart area (`#chart`'s contents), and the page calls neither `init` nor `createChart` and does not update `#status` or `data-wasmchart-backend`. Without `fixture`, WART-9's page is unchanged, so `playground.spec.ts` and `gpu-clear.spec.ts` are unaffected. In fixture mode the page does not rewrite the URL, so `fixture` is never dropped; to change the renderer, edit the URL.
- **1M-point noise (C3)**: seed 42, normal noise with σ = 1 px added to each y, using whatever normals API `tests/fixtures/gen.ts` exposes (adapt to its function name). Neither the amplitude nor the call is asserted.
- WART-56's `fixtures` feature, `pnpm build:wasm:test` and the X15 fixture page on port 4174 exist before starting.
- The `all-marks` Point check is part of `canvas2d.spec.ts`, runs at DPR 1 on a 640×400 canvas, and is sampled at `round(at)`.
- The 0×0 and NaN-width checks call `fixture_render_canvas2d` and assert that nothing throws; the export returns `Ok(())` in those cases.
- The bottom axis is the horizontal `#8c959f` Line with the largest y, as in round 1.

## API
No public API change. `canvas.wasm` grows by the renderer (WART-10's size report). The fixture export is only in the test wasm (WART-56 asserts release builds have no `fixture_` export).

## Acceptance criteria
- [ ] The spec asserts the gridline colour `#e6e8eb` at the topmost device row of the middle gridline, and the axis colour `#8c959f` (140,149,159) at the topmost device row of the axis, both found by stroke colour in the fixture JSON at run time and sampled at the x midpoint between the first two vertical tick Lines, at DPR 1, 2 and 3.
- [ ] Browser spec `packages/conformance/tests/canvas2d.spec.ts` on the X15 fixture page (package `canvas` only: this renderer exists only there; the spec creates a 640×400 CSS px canvas with `page.evaluate`, imports `/packages/conformance/wasm/canvas.test.js`, inits it with the `.test.wasm` URL and calls `fixture_render_canvas2d`) with `deviceScaleFactor` 1, 2 and 3 renders `empty-axes`; reading the canvas with `getImageData`, the bottom axis line (1 CSS px, snapped) covers exactly `dpr` device rows whose pixels equal the axis colour exactly, with no partially blended row next to it.
- [ ] Same test at DPR 1.5: the axis covers exactly 2 device rows (`round(1.5)`).
- [ ] Rendering `all-marks.scene.json` (WART-16) succeeds; the centre pixel of its Point equals the Point's fill colour.
- [ ] Rendering with size 0×0 and with NaN width does not throw.
- [ ] A scene with one Path of 1,000,000 points renders without error (time noted in the PR; no budget here).

## Testing
Playwright spec `packages/conformance/tests/canvas2d.spec.ts` on the X15 fixture page (port 4174, `webServer` entry from WART-56), run in the four root Playwright projects `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit` (T1, root `playwright.config.ts` from WART-10); `firefox` and `webkit` are non-gating until WART-51 (X13). No new projects. Pixel equivalence with SVG is checked by WART-27.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Playground fixture route documented in `examples/playground/README.md`
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Which package uses this? → A: `@wasmchart/canvas`. (repo: docs/decisions.md D2)
- Q: What scene does it render to prove itself? → A: WART-16's hand-written `tests/fixtures/empty-axes.scene.json`; so this depends on WART-16, not WART-19. (repo: docs/decisions.md A2)
- Q: How is a Point drawn? → A: Canvas2D `arc`, never tessellated. (repo: docs/decisions.md A1)
- Q: Browsers? → A: Baseline D5; CI runs Playwright Chromium, Firefox, WebKit on every PR. (repo: docs/decisions.md D5/D20)
- Q: Expose a low-level render function? → A: No; fixture exports exist only in non-published builds. (repo: docs/decisions.md D13)
- Q: Who draws text? → A: The DOM label layer. (repo: docs/architecture-plan.html, "Text")
- Q: Non-integer DPR? → A: Backing = round(css·dpr); lines snapped with `snap_line`. (author)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Where do browser specs live and which projects run them? → A: One root `playwright.config.ts` (WART-10) with exactly four projects; specs under `packages/*/tests/**/*.spec.ts`, `examples/**/tests/**/*.spec.ts` or `tests/browser/**`; no ticket adds projects; specs parametrise over package; the gpu package uses `backend: 'auto'` so the backend follows the project. (repo: docs/decisions.md T1)
- Q: Are Firefox/WebKit failures blocking? → A: Not until WART-51 merges; those jobs run but are non-gating. (repo: docs/decisions.md X13)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Which wasm do browser tests load? → A: The test build `packages/conformance/wasm/{canvas,gpu}.test.wasm` (feature `fixtures`, built by `pnpm build:wasm:test`, from WART-56), loaded by importing its glue on the X15 fixture page. (repo: docs/decisions.md X7, X15)
- Q: Relationship to WART-8's code; who owns `Renderer`/`RenderError` (B1, B2)? → A: WART-8's path stays until WART-28; this ticket owns the trait and error enum with three variants. (repo: docs/decisions.md X18)
- Q: How do tests reach `fixture_render_canvas2d` (B3)? → A: The X15 fixture page with the glue imported directly; the playground `?fixture=` route stays for manual viewing only and does not import from WART-5, so WART-5 is not a dependency. (author, repo: docs/decisions.md X15)
- Q: Pixel locations, Point choice, 1M-point scene, export cfg, background fill, per-mark state, errors, changeset, size gate (B4–B6, C1–C7)? → A: As in *Implementation details (round 1)*. (repo: docs/decisions.md X14, junior default)
- Q: Gridline sample, Rect snapping, `RenderError` impls, context options, renderer per call, missing test build (round 2 C1–C6)? → A: As in the acceptance criteria and *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: Changeset? → A: One `minor` changeset naming both packages (supersedes the round-1 "no changeset"). (repo: docs/decisions.md X12)
- Q: Which rows and how lines are identified (round 3 B1, B2)? → A: Lines picked by stroke colour from the fixture JSON at run time (axis `#8c959f`, gridlines `#e6e8eb`); topmost device row; x midpoint between the first two vertical tick Lines; robust to WART-19's regeneration. (author)
- Q: `snap_line` at DPR 1.5, where to add a missing Point (round 3 C1, C2)? → A: As in *Round 3 details*. (junior default)
- Q: How the scene JSON reaches the page (round 4 C1)? → A: Fetched from the X15 fixture page server; no config change. (author)
- Q: Covered Point, 1M-point test in other browsers (round 4 C2, C3)? → A: As in *Round 4 details*. (junior default)
- Q: Changeset packages? → A: One `minor` entry naming `@wasmchart/canvas` and `@wasmchart/gpu`. (repo: docs/decisions.md X12)
- Q: Which `renderer` values does the `?fixture=` route render (round 5 C1)? → A: Only `canvas`, including the default and fallback; `gpu` and `gpu-webgl2` show `fixture route supports renderer=canvas only`. (author)
- Q: Does fixture mode replace the normal startup (round 5 C2)? → A: Yes; the fixture canvas replaces the chart area and neither `init` nor `createChart` is called. (author)
- Q: Noise for the 1M-point Path (round 5 C3)? → A: Seed 42, normal noise σ = 1 px on y, via whatever normals API `gen.ts` exposes. (author)
- Q: Round 5 assumptions (WART-56 fixture page exists; Point check at DPR 1 sampled at `round(at)`; 0×0/NaN return `Ok(())`; bottom axis = largest-y `#8c959f` Line)? → A: Correct as stated. (author)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes

## Grooming log

### Round 1
- B1/B2 → X18 (repo)
- B3 → X15 page for tests; playground route manual only (author)
- B4–B6 → junior guesses (junior default)
- C1–C7 → junior guesses (junior default)
- WART-5 not added (the route imports the glue directly)

### Round 2
- C1–C6 → junior guesses (junior default)
- Global: changeset (X12) replaces "no changeset"

### Round 3
- B1/B2 line identification → by stroke colour at run time (author)
- C1, C2 → junior guesses (junior default)

### Round 4
- C1 → fetch from X15 page (author)
- C2, C3 → junior guesses (junior default)
- Changeset names both packages (X12)

### Round 5
- C1 → only `renderer=canvas` renders; gpu values show `fixture route supports renderer=canvas only`. (author)
- C2 → fixture canvas replaces the chart area; no `init`/`createChart`; no URL rewrite in fixture mode. (author)
- C3 → seed 42, normal σ = 1 px. (author)
- Assumptions → confirmed, written into Round 5 details. (author)

### Round 6: READY
