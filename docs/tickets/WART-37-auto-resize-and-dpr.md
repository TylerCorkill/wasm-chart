---
id: WART-37
title: Add auto-resize and device-pixel-ratio change handling
status: ready
groomed: 2026-12-11, 6 rounds
tracker: https://linear.app/theboiler/issue/WART-37
depends-on: [WART-10, WART-18, WART-22, WART-23, WART-24, WART-26, WART-27, WART-28, WART-36, WART-38, WART-56]
---

## Why
Charts live in responsive layouts and move between screens with different pixel densities. Today the canvas keeps its first size and looks blurry after a DPR change. Done when a chart follows its container's size and stays sharp after a DPR change, and a resize does not redo data work.

## Scope
**In scope**
- `packages/api/src/resize.ts` (new): one shared `ResizeObserver` and one DPR listener for all charts on the page, created lazily with the first chart and removed when the last chart is destroyed; the pure function `clampDpr`; and `measure(el: HTMLElement): { w: number; h: number }`, the content-box size as `clientWidth`/`clientHeight` minus computed padding (used by the creation path, WART-36's rebuild path and `resize()`; the caller applies `clampDpr(w, h, window.devicePixelRatio)`; the `ResizeObserver` path does not call it and reads `contentBoxSize` directly). Import-safe on the server: nothing touches `window` at module load (D10). (measure: author, round 4)
- `packages/api/src/frame.ts` (new, internal, not exported from the package entry): `scheduleFrame(chart, work?: () => void): void` (one pending frame per chart; queued `work` callbacks run before the render in that frame) and `cancelPending(chart): void` (drops the pending frame and its queued work). This PR refactors WART-36's frame scheduling (the one-render-per-task rule and `destroy`'s frame cancel) onto it, with no behaviour change for WART-36's tests. `resize()` calls `cancelPending` then runs synchronously. (author, round 4)
- `packages/api/src/handle.ts`: public `resize()`; the chart's resize disposer pushed onto WART-36's disposer list. While no handle exists yet (wasm still loading, deferred 0×0 build, or a rebuild pending), `resize()` stores the pending size and DPR for the coming build, does no layout and does not throw. (round 5)
- `crates/wasmchart-wasm` `Handle::resize(width_css: f32, height_css: f32, dpr: f32)`: after the first build it replaces WART-28's `Handle::set_size`. It stores the size and DPR and calls WART-28's `BuiltChart::relayout` (stages 6 and 7: `layout` +1, `marks` +1), passing the `TextMeasure` the Handle stored at build time, unchanged (author, round 4). Like `set_size`, it does no validation (TS guarantees finite, non-negative values) and returns `()` (junior default, round 4). It does **not** render; TS calls the existing `Handle::render()` (stage 8, `render` +1) from the chart's frame task, or right after `resize()` in the synchronous path. (junior default, round 2)
- **`set_size` stays** for every freshly created handle: first build, the deferred build after 0×0, and WART-36's type-change rebuild, each passing the clamped DPR. `Handle::resize` is used only on an existing, already-built handle. Both are exported on the Rust `Handle`. (junior default, round 3)
- The renderers keep owning the backing store (WART-22 Canvas2D, WART-24/26 WebGPU and WebGL2): at render they read the CSS size and DPR stored on the Handle by `set_size`/`resize` (not a `render` argument) and set `canvas.width = round(cssW × dpr)`, `canvas.height = round(cssH × dpr)` (Rust `f32::round`, i.e. the same as `Math.round` for these positive values), identically in all three renderers, only when changed. TS never sets them. (junior default, round 3)
- **Creation path** (`createChart`, WART-28): uses the same content-box measure and `clampDpr` as `resize()` for the first build's size and DPR. WART-8's TS `canvas.width/height` assignment in `createChart` is removed in this PR. (author, round 2)
- **WART-36's type-change path**: this PR switches it from the creation-time size/DPR to `measure()`/`clampDpr` (current container size). (author, round 3)
- WART-36's frame scheduling is reused through `frame.ts` (`scheduleFrame`/`cancelPending`, added by this PR); no second rAF loop. The shared DPR listener calls each chart's own handler, which re-reads `devicePixelRatio` and schedules that chart's frame.
- Warning W090 (X1 range) added to `docs/warnings.md`.

**Out of scope**
- Zoom/pan (D14).
- Re-layout when fonts load (WART-17).
- Element sizing CSS (WART-42).
- Padded containers: padding/border on the container is not supported (documented); labels and tooltip align to the content box only when padding is 0.
- Guards against auto-height feedback loops (documented instead).

## Behaviour
- **Container size** = the content box of the element passed to `createChart(el, …)`: `ResizeObserverEntry.contentBoxSize` on the observer path; in `resize()`, `el.clientWidth/clientHeight` minus computed padding. Fractional CSS sizes are passed through unrounded. The canvas fills it via `display:block;width:100%;height:100%` (WART-8). The container must have a definite size; with `height:auto` the chart's height is whatever the layout gives (docs say so). (junior default)
- **DPR** = `window.devicePixelRatio` read when the frame runs. Changes are detected with `matchMedia(\`(resolution: ${devicePixelRatio}dppx)\`)`, re-armed after each change; browser zoom counts the same way. (junior default)
- **Effective DPR**: `clampDpr(cssW, cssH, dpr) = min(dpr, 8192 / max(cssW, cssH))` so neither backing-store side exceeds 8192 device px; no area cap and no floor (the effective DPR can go below 1 for containers wider than 8192 CSS px). Bad input: a non-finite or ≤ 0 `dpr` is treated as 1; if `cssW` or `cssH` is 0, negative or NaN, `dpr` (after that fallback) is returned unchanged, since the zero-size path skips all work anyway. TS passes the effective DPR to `Handle::resize`. (junior default, round 2)
- **W090**: whenever clamping lowers the DPR for a layout or build that actually runs (creation, deferred build, rebuild, resize), warning `[wasmchart W090] chart is <w>×<h> CSS px; device pixel ratio lowered from <dpr> to <eff> to stay under 8192 px per side` is printed through X1's `warn(chart, { code: 'W090', message: '<text after the prefix>' })` with no `path`, so the printed line is exactly the one shown. Dedup is **per chart** (X1's `WeakMap` keyed by chart): the same message prints once per chart, so two charts may each print it; a different clamped size prints a new line. No separate flag. (author: code W090; dedup: author, round 3, per X1). Number format: `<w>` and `<h>` are rounded to integers; `<dpr>` and `<eff>` are printed with at most 2 decimals, trailing zeros trimmed (`Number(x.toFixed(2)).toString()`). Example for 5000×100 at DPR 2: `[wasmchart W090] chart is 5000×100 CSS px; device pixel ratio lowered from 2 to 1.64 to stay under 8192 px per side`. (junior default, round 2)
- **"Last used" size and DPR**: the values given to the most recent layout or build; before the first build, the stored pending values. (junior default, round 2)
- **Observer path**: a notification whose size and effective DPR equal the last used ones is ignored (so the observer's initial callback adds no layout). This includes a DPR change that leaves the effective DPR unchanged on a clamped chart, and a batch of changes that ends at the starting size. Otherwise the work is scheduled for the next animation frame; several notifications in one frame (size and DPR together included) cause one layout + render. (junior default)
- **One pending frame per chart**: resize/DPR work and WART-36's deferred render share one frame task. If `update`/`setData` ran in the same task, their stages have already run eagerly (WART-36); the frame does stage 6 → 8 once. (junior default)
- **Stages**: a resize re-enters at stage 6 (layout, marks, render). Ingest, transform and stage 2 do not run; `counters()` shows `layout` +1, `transform`/`ingest`/`parse` +0.
- **`resize()`**: measures synchronously and runs stage 6–8 synchronously, even if size and DPR are unchanged (`layout` +1). For hosts where the observer does not fire. It clears the chart's pending frame work (resize/DPR work and WART-36's pending render flag), so no extra paint follows: `render` +1 exactly. After `destroy` it throws `wasmchart: chart has been destroyed` (WART-36). At zero size it is a silent no-op (no throw). (junior default; pending frame: junior default, round 2)
- **Zero width or height**: no layout or render, no counters change, no console output; the canvas, label layer and tooltip are left as they are. A chart created at 0×0 runs stages 2–5 at build and defers layout/render until the first non-zero size, which goes through the same path. (junior default)
- **Before wasm is ready**: the latest size and DPR are stored and used for the first build, so a size change during the wasm load still gives exactly one layout (at first build). (junior default; round 2)
- **Tooltip and hover target**: after a layout actually runs because of a resize or DPR change (not on an ignored notification), this ticket calls WART-38's internal `clearHover(chart)`, which clears the current target silently and hides the tooltip until the next hover. (author, round 3) The DOM label layer (WART-23) is updated from the new scene. (round 2: junior default)
- **DPR listener wiring**: `matchMedia(...).addEventListener('change', handler, { once: true })`, re-armed with a new query for the new DPR inside each handler; `addListener` is not used (D5). When the last chart is destroyed the listener is removed and the observer disconnected; the next `createChart` creates them again lazily. (junior default, round 2)
- **Hidden tabs**: rAF does not fire, so resize work waits until the tab is visible. Accepted.
- Applies to Canvas2D, WebGPU and WebGL2; the backing-store assertion holds for all three (the WebGL2 output canvas is sized by the renderer the same way).

## API
```ts
export interface Chart {
  /** Re-measures the container and redraws synchronously. Called automatically via ResizeObserver. */
  resize(): void;
}
// internal, packages/api/src/resize.ts
export function clampDpr(cssW: number, cssH: number, dpr: number): number;
export function measure(el: HTMLElement): { w: number; h: number };
// internal, packages/api/src/frame.ts
export function scheduleFrame(chart: Chart, work?: () => void): void;
export function cancelPending(chart: Chart): void;
```
`Handle::resize` is internal. Not breaking. No trimming impact.

## Acceptance criteria
Fixtures: a 2-series line chart from `tests/fixtures/gen.ts` (X11), title set, public API and test wasm on the X15 fixture page (WART-56: `packages/conformance/page/`, whose Vite `resolve.alias` maps each package's glue to `packages/conformance/wasm/<pkg>.test.js`; the page then calls `init({ wasm: <url of <pkg>.test.wasm> })`; a release glue is never paired with a test wasm) (X7, X15).
- [ ] Playwright (headless Chromium, which fires rAF; no retries, a miss fails): container 400×300 → 600×200 CSS px; within 2 animation frames `canvas.width/height` equal `round(600*dpr)`/`round(200*dpr)`; `layout` +1, `transform`/`ingest`/`parse` +0.
- [ ] Playwright: creating a chart and waiting 2 frames gives `layout` exactly 1 (observer's initial callback ignored).
- [ ] Playwright: 10 size changes in one `page.evaluate`, the last differing from the starting size, cause exactly 1 layout.
- [ ] Playwright: after a DPR change from 1 to 2 (CDP `Emulation.setDeviceMetricsOverride`), `canvas.width === Math.round(canvas.clientWidth * 2)`, and the canvas pixels match the expected image within WART-27's default tolerance, unchanged. The expected image is the test hook's `svg()` (X7) for the same chart at the same size, rendered at DPR 2 with WART-27's exported compare helper; if WART-27 exports no importable helper, copy its rasterise-and-compare approach into this spec. (junior default, round 2)
- [ ] Playwright: a 0×0 container changes no counters and logs nothing (console spy); resizing it to 300×200 gives `layout` +1 and a non-background pixel at the plot centre.
- [ ] Playwright: after `destroy()`, resizing the container changes no counters (read via the hook, which works after destroy) and logs no error; `chart.resize()` throws the destroyed error.
- [ ] Playwright: a visible tooltip is hidden after a container resize (via `clearHover`), and the next move fires a fresh `hover`.
- [ ] Playwright: two 5000×100 charts at DPR 2 each print the W090 line once (per-chart dedup).
- [ ] Vitest: `clampDpr` cases (no clamp, clamp on width, clamp on height, `dpr` 0/NaN/Infinity → treated as 1, zero size → `dpr` unchanged, 100000 CSS px → below 1); a Playwright check that a 5000×100 container at DPR 2 gives `canvas.width === 8192` and prints exactly the W090 line in the example above, once.
- [ ] Playwright: a manual `chart.resize()` after `update({ title: 'x' })` in the same task gives `render` +1 after two frames (no extra paint).
- [ ] Playwright: the first build uses the clamped content-box size: a 5000×100 container at DPR 2 created fresh gives `canvas.width === 8192` with no TS code setting `canvas.width` (grep check: `packages/api/src` has no assignment to `canvas.width`/`canvas.height`).
- [ ] All Playwright criteria for canvas and gpu, in projects `chromium-webgpu` and `chromium-webgl2` (T1).

## Testing
Playwright specs in `packages/conformance/tests/` through the root config (T1), parametrised over package; tests make changes in one `evaluate` and wait with `await new Promise(requestAnimationFrame)` twice. Vitest in `packages/api/tests/` (X12). Firefox/WebKit via WART-51; the DPR test uses Chromium CDP only and may be skipped in Firefox/WebKit with a linked WART issue (T1).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] TSDoc on `resize()`; note in the package READMEs and TSDoc (not the WART-53 site): the container needs a definite size and no padding
- [ ] W090 added to `docs/warnings.md`
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Where does the test wasm come from? → A: WART-56's `pnpm build:wasm:test` / CI `test-wasm` artifact (repo: docs/decisions.md X15)
- Q: Which browsers must have ResizeObserver? → A: all targets; required baseline (repo: docs/decisions.md D5)
- Q: Zoom or pan? → A: not in the MVP (repo: docs/decisions.md D14)
- Q: Server-safe import? → A: yes, nothing touches `window` at load (repo: docs/decisions.md D10)
- Q: How is "re-enters layout only" asserted? → A: WART-36 counters via the X7 hook (repo: docs/decisions.md X7)
- Q: Fixtures and expected images? → A: shared generator (X11); expected image = hook `svg()` rendered by the WART-27 harness at DPR 2 (repo: docs/decisions.md X11, X7; author)
- Q: Warning when DPR is clamped? → A: yes, W090 from WART-37's range (repo: docs/decisions.md X1, D22; author)
- Q: `resize()` semantics; initial observer callback; same-frame merging? → A: sync measure + render, always runs layout; unchanged notifications ignored; one pending frame per chart (junior default)
- Q: Zero size? → A: nothing changes, nothing logged; 0×0 creation defers layout (junior default)
- Q: Who sets `canvas.width/height`, where is the clamp? → A: renderers set it when changed; `clampDpr` in TS; effective DPR passed to Rust (junior default)
- Q: Container size, padding, fractional sizes? → A: content box; padding unsupported and documented; fractional passed through (junior default)
- Q: Tooltip on resize? → A: hidden until next hover (junior default)
- Q: Auto-height containers? → A: documented, no guard (junior default)
- Q: Before wasm is ready? → A: latest size/DPR stored and used for first build (junior default)
- Q: Observer lifetime? → A: lazily created, removed with the last chart (junior default)
- Q: Changeset? → A: one `minor` naming canvas and gpu (repo: docs/decisions.md X12)
- Q: Browser test layout? → A: root config, T1 projects (repo: docs/decisions.md T1)
- Q: How does `Handle::resize` relate to `set_size`/`relayout`, and does it render? → A: replaces `set_size` after first build, calls `relayout` (stages 6–7); TS calls `render()` (junior default, round 2)
- Q: Does the creation path use the content-box measure and `clampDpr`? → A: yes; WART-8's TS backing-store assignment is removed (author, round 2)
- Q: What is "last used" size/DPR before the first build? → A: the stored pending values; one layout at first build (junior default, round 2)
- Q: W090 once per chart or per message? → A: per chart, X1's dedup (author, round 3; replaces round 2's per-message answer)
- Q: W090 number format? → A: integer CSS sizes; DPRs at most 2 decimals, trailing zeros trimmed (junior default, round 2)
- Q: `clampDpr` bad input and floor? → A: no floor; bad `dpr` → 1; zero/bad size → `dpr` unchanged (junior default, round 2)
- Q: `resize()` with a pending frame? → A: clears pending resize work and render flag; `render` +1 (junior default, round 2)
- Q: Ignored notifications and the tooltip? → A: tooltip hidden only when a layout runs (junior default, round 2)
- Q: DPR listener API and lifetime? → A: `addEventListener('change', …, { once: true })`, re-armed; torn down with the last chart and recreated lazily (junior default, round 2)
- Q: DPR test tolerance and helper? → A: WART-27's default tolerance and exported helper; copy its approach if not exported (junior default, round 2)
- Q: End size of the 10-change batch? → A: differs from the start size (junior default, round 2)
- Q: Is WART-28 a dependency? → A: yes, added (author, round 3)
- Q: `set_size` vs `resize`? → A: `set_size` for every fresh handle (first build, deferred, rebuild) with clamped DPR; `resize` only on built handles (author, round 3)
- Q: W090 at creation/rebuild, `warn` fields, dedup scope? → A: same helper everywhere a clamped layout runs; `{ code, message }` with no path; dedup per chart per X1 (author, round 3)
- Q: Where do renderers get size/DPR; rounding? → A: stored on the Handle; `round` in all three renderers (junior default, round 3)
- Q: How is the hover target cleared on resize? → A: WART-38's internal `clearHover(chart)` after a layout-causing resize (author, round 3)
- Q: What internal frame API is used? → A: new `frame.ts` with `scheduleFrame(chart, work?)`/`cancelPending(chart)`; WART-36's code refactored onto it (author, round 4)
- Q: What is `measure()`? → A: `measure(el): {w,h}` in `resize.ts`, client size minus padding; caller clamps; observer reads `contentBoxSize` (author, round 4)
- Q: Which `TextMeasure` does `Handle::resize` use? → A: the one stored at build time (author, round 4)
- Q: `resize` validation / return? → A: none, `()` like `set_size` (junior default, round 4)
- Q: `warn` key at creation? → A: handle exists first (junior default, round 4)
- Q: Throttled rAF? → A: headless Chromium; fail, no retries (junior default, round 4)
- Q: `resize()` with no handle yet? → A: store the pending size and DPR, no layout, no throw (junior default, round 5)
- Q: What if a counter the tests read is missing? → A: this PR adds it to the X7 hook and says so in the PR (author, round 5)
- Q: Who owns `build:wasm:test` and `packages/conformance/page/`? → A: WART-56, per `docs/decisions.md` X15 (author, round 5)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- This PR switches WART-36's type-change path to `measure()`/`clampDpr`.
- This PR also changes WART-36's frame scheduling (moved onto `frame.ts`).
- W090 at creation and rebuild: the chart handle object exists before the first build runs, so `warn(chart, …)` has its WeakMap key (junior default, round 4).
- `build:wasm:test` and the fixture page `packages/conformance/page/` are owned by WART-56 (`docs/decisions.md` X15), though WART-56's title names only part of that.
- Assumed (round 4): the `layout`/`marks` counters are already exposed through the X7 hook by WART-28/36 (round 5: if one is missing, this PR adds it and says so in the PR); the CSS rule `display:block;width:100%;height:100%` stays in WART-8's code; a DPR change with no size change on an unclamped chart schedules one frame running stage 6 → 8 once and calls `clearHover`.
- Plan pipeline: "a resize re-enters at stage 6 and skips the transform".

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: chart and snapshot for tests → X11, X7, X16
- B2: `resize()` and observer semantics → junior default (X14)
- B3: zero-size container → junior default (X14)
- B4: backing-store owner and dpr → junior default (X14)
- B5: container size definition → junior default (X14)
- B6: tooltip/labels on resize → junior default (X14)
- B7: auto-height containers → junior default (X14)
- C1: warning on DPR clamp → X1, D22 (W090)
- C2: counters after destroy → X7
- C3: resize before wasm is ready → junior default (X14)
- C4: observer lifetime → junior default (X14)
- C5: which DPR value → junior default (X14)
- C6: test timing → junior default (X14)
- C7: changeset → X12
- C8: WebGL2 bitmaprenderer sizing → junior default (X14)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: `Handle::resize` replaces `set_size`, calls `relayout`; TS calls `render()` → junior default
- B2: creation path uses content-box measure and `clampDpr`; WART-8's TS backing-store assignment removed → author override (yes)
- B3: "last used" = most recent layout/build values or stored pending values → junior default
- C1: W090 dedup per message via `warn()` → author override
- C2: W090 number format → junior default
- C3: `clampDpr` bad input, no floor → junior default
- C4: synchronous `resize()` clears pending frame work → junior default
- C5: tooltip hidden only when a layout runs → junior default
- C6: `addEventListener('change')`, lazy teardown and recreation → junior default
- C7: WART-27 default tolerance and helper → junior default
- C8: batch ends at a different size → junior default
- Assumptions made explicit: docs in READMEs/TSDoc; hidden tabs wait; CDP-only DPR test; destroyed error text from WART-36; zero-size `resize()` is a no-op; only `resize()` added to `Chart`

### Round 3
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: WART-28 added to depends-on (no cycle: WART-28 does not depend on WART-37); breakdown synced → author
- B2: `set_size` for fresh handles, `resize` for built ones → author (guess)
- B3: W090 at every clamped layout via `warn(chart, { code, message })`; dedup per chart (X1) → author, replacing round 2's per-message rule
- C1: per chart → author
- C2: renderers read size/DPR from the Handle, `round` everywhere → junior default
- Calls WART-38's `clearHover(chart)` after a layout-causing resize → author
- Notes: switches WART-36's type-change path to `measure()`/`clampDpr`
- Assumptions made explicit: reuse WART-36's frame task; per-chart DPR handlers; W090 only when a layout runs; existing Chromium projects

### Round 4
Verdict: NOT READY. Folded:
- B1: new internal `frame.ts` (`scheduleFrame`, `cancelPending`); WART-36's frame code refactored onto it; Notes line added → author
- B2: `measure(el): {w,h}` in `resize.ts`; caller applies `clampDpr`; observer uses `contentBoxSize` → author
- B3: `Handle::resize` reuses the build-time `TextMeasure` → author
- C1: no validation, returns `()` → junior default
- C2: handle exists before W090 → junior default
- C3: no retries in headless Chromium → junior default
- Assumptions made explicit in Notes

### Round 5
Verdict: NOT READY. Folded:
- C1: `resize()` with no handle stores the pending size/DPR, no layout, no throw → junior default
- C2: counters assumed present; a missing one is added by this PR and named in the PR → junior default plus author
- C3: confirmed WART-56 owns `build:wasm:test` and the fixture page (X15); Notes line added → author

### Round 6: READY
