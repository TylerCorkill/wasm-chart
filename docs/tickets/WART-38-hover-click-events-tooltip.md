---
id: WART-38
title: Add hover, leave and click events and the default tooltip
status: ready
groomed: 2026-12-11, 4 rounds
tracker: https://linear.app/theboiler/issue/WART-38
depends-on: [WART-10, WART-12, WART-13, WART-14, WART-16, WART-20, WART-23, WART-27, WART-28, WART-29, WART-30, WART-31, WART-34, WART-36, WART-56]
---

## Why
Users need to read exact values and react to clicks. The core already has a hit-test index (WART-16); nothing connects pointer input to it. Done when hovering a line or histogram fires typed events with the datum and shows a CSS-styleable tooltip, in both packages.

## Scope
**In scope**
- `packages/api/src/events.ts` (new): pointer listeners on the chart's canvas, `on()`, payload building.
- `packages/api/src/tooltip.ts` (new): the default DOM tooltip and its stylesheet.
- `crates/wasmchart-core/src/charts/mod.rs`: `ChartKind::hit(spec, derived, ctx: &HitCtx, p: Pt) -> Option<HitResult>` with default `None`, and a forwarding `hit` on the `BuiltChart` trait object (WART-28). `Built<K>` keeps what `hit` needs (per-series pixel x arrays sorted, bin edges in px). Line and histogram implement it.
- `crates/wasmchart-wasm`: `Handle::hit_test(x_css: f32, y_css: f32) -> JsValue` (shape below), `Handle::format_x(v: f64) -> String`, `Handle::format_y(v: f64) -> String`.
- A Criterion bench `crates/wasmchart-core/benches/hit_test.rs`.
- The disposer for listeners and tooltip node, pushed onto WART-36's per-chart list; an entry in WART-36's `onSpecDomChange` hook list (called after every successful `update`/`setData`/rebuild, WART-36 round 2) that applies `tooltip` and `theme`; an entry in WART-36's `onCanvasReplaced` hook list that moves the pointer listeners from the old canvas to the new one after a type change.
- Internal export `clearHover(chart: Chart): void` from `packages/api/src/events.ts` (not exported from the package entry): clears the current target silently (no event), cancels a pending hover frame and hides the tooltip. Used by this ticket's own `onSpecDomChange` hook and called by WART-37 after a layout-causing resize. (author, round 3)

**Out of scope**
- The `tooltip` spec field itself: WART-12 already defines `tooltip: Option<bool>` in `CommonSpec`; no Rust spec change here.
- `chart-hover`/`chart-leave`/`chart-click` DOM events (WART-42).
- Hiding the tooltip on resize/DPR change: WART-37 calls `clearHover(chart)`; this ticket has no resize test of its own.
- Brushing, zoom, pan (D14); keyboard navigation; framework-typed event props (D14).
- Docs pages (WART-53).

## Behaviour
**Pointer input**
- Listeners on the canvas only: `pointermove`, `pointerleave`, `pointercancel` (treated as leave), `pointerdown`/`pointerup`. Coordinates: `clientX − canvas.getBoundingClientRect().left` (and top), CSS px, no CSS-transform compensation. No `touch-action` is set. (junior default)
- Hover hit-testing runs at most once per animation frame with the latest position. `pointermove` **and `pointerdown`** queue a hover hit-test. `pointerleave` fires `leave` synchronously and cancels a pending frame hit-test. (junior default; pointerdown: author, round 3)
- Click = primary button (`button === 0`) down and up on the canvas with < 5 CSS px movement. At `pointerup`, any pending hover hit-test is first **flushed synchronously** (so `hover` fires before `click`), then the click hit-test runs synchronously at the `pointerup` position. `click` fires only when there is a target. The same order holds for a fast mouse move-then-click inside one frame. (junior default; flush: author, round 3)
- Pointer filtering: events with `isPrimary === false` (a second touch point) are ignored. Mouse, pen and touch are otherwise treated the same. Hover continues during a drag; moving 5 CSS px or more between down and up suppresses only the `click`. (junior default, round 3)
- Touch: a tap gives `hover` then `click` with the same target, then `leave` (from `pointerleave`), which hides the tooltip. (junior default)
- Only the plot rect is hit-testable; outside = no target. Nothing on CPU reads back from the GPU.

**`hit_test` result** (wasm → TS): `null` for no target, else
`{ kind: 'line', primary: number, xIsTime: boolean, items: [{ seriesIndex, index, x, y, px, py }] }` or
`{ kind: 'histogram', xIsTime: false, items: [{ index, x0, x1, count, value, px, py }] }`.
`index` is the user's original input row (mapped through WART-29's `source_index`, X10). TS maps `seriesIndex` to the series `id`, wraps `x` in `Date` when `xIsTime`, and builds the public payload. (junior default)

**Line rule**
- Binary-search each series' sorted pixel-x array (no `HitIndex`), skipping NaN/null points; the winning data x is the one nearest the pointer x across all series (tie → lower x). No distance cap: any point in the plot rect hits.
- Duplicate x within one series: one item per series, never one per duplicate. The row used is the first in sorted order with that x, ties broken by the lowest original `source_index`. (junior default, round 2)
- `items` = every series with a finite point whose data x equals the winning x exactly (so with unequal x grids, `items` may have one entry). `primary` = the item whose pixel y is nearest the pointer y. Datum = the data vertex, whatever the curve type. (junior default)
- `datum` values come from the user's original columns at `index` (X10).

**Histogram rule**
- The bin whose `[x0, x1)` (last bin closed) contains the pointer's data x; the 1 px gap between bars belongs to the right bin. Empty bins hit, with `point.y = y(0)`. `value` = the normalised y (count, density or percent). (junior default)

**Events**
- `hover` fires when the target (primary series + index) changes, including moving vertically between series at the same x (the tooltip content is unchanged then, since it lists all items); `leave` once when going from a target to none, or on pointer leave/cancel.
- After `update`, `setData` or a rebuild (this ticket's `onSpecDomChange` hook) or a layout-causing resize (WART-37 calling `clearHover`), the current target is cleared silently (no event) and the tooltip hidden; the next move gives a fresh `hover`. `ChartLeaveEvent.nativeEvent` is `null` only when `leave` is raised without a pointer event (e.g. `destroy` while hovered). (junior default)
- Handlers live on the JS chart handle: `on()` works before wasm is ready, survives rebuilds, is cleared on `destroy`. Dispatch iterates a snapshot; unsubscribing during dispatch affects later events. An exception in one handler is reported with `console.error('wasmchart:', err)` and the others still run. (junior default)
- No data or wasm not ready: no events. TS skips `hit_test` when there is no handle; Rust `hit_test` returns `null` when there is no layout yet (deferred 0×0) or the plot rect is empty. (junior default, round 3)
- `items` is in series (spec) order and includes the primary item; the event's top-level `series`, `index`, `datum`, `point` equal the primary item's. Tooltip rows use the same order. `hover` is not re-fired while the primary series and index stay the same, whatever the pointer position. (junior default, round 3)
- With `tooltip: false`, listeners and hit-testing still run and events fire.
- On `destroy`, only the tooltip node and listeners are removed; `data-wasmchart-theme`, the inline `position:relative` and the shared `<style id="wasmchart-tooltip-style">` (used by other charts) stay. (junior default, round 3)
- `ChartItem.point`, `pointer` and the tooltip anchor are canvas-relative CSS px; the tooltip is positioned relative to the container. These coincide because padded containers are unsupported (WART-37). With `source_index` `None`, `index` is the drawing-order index; since WART-29 keeps duplicate x in input order, "first in sorted order" and "lowest `source_index`" are the same.
- Non-finite `y` values never appear in a tooltip row, since the hit rule skips them.

**Default tooltip (P20)**
- Created at chart creation unless `tooltip === false`; hidden with the `hidden` attribute; never at import (D10).
- DOM (all text via `textContent`):
  - Line: `div.wasmchart-tooltip > div.wasmchart-tooltip-x` (x formatted by `format_x`), then one `div.wasmchart-tooltip-row > span.wasmchart-tooltip-swatch + span.wasmchart-tooltip-name + span.wasmchart-tooltip-value` per item; swatch background = series colour (WART-31), name = series `name` or `id`, value = `format_y(y)`.
  - Histogram: `div.wasmchart-tooltip-x` with `[a, b)` (`[a, b]` for the last bin), a and b via `format_x`; one row with `value` via `format_y`.
  - Inside the chart container, `position:absolute`, `pointer-events:none`, `role="tooltip"`; placed 12 px right and 12 px above `point` (the primary item's vertex, not the raw pointer), flipped to the other side if it would overflow, clamped to the container's client rect. (junior default). Placement has no acceptance criterion beyond those listed.
  - Containing block: when the tooltip is first created, if the container's computed `position` is `static`, the SDK sets `style.position = 'relative'` inline on it. It is not undone on `destroy`. (junior default, round 2)
- **Formatting values** (`format_x`/`format_y`): numbers use P1 with the axis tick step's precision plus up to 2 extra decimals, trailing zeros trimmed; time uses the finest single format of the axis's current tick level (P2 multi-scale formats), honouring `utc` (D6); percent adds `%` (P19); density has no suffix. (junior default)
- **Styling** through `--wasmchart-tooltip-bg`, `--wasmchart-tooltip-fg`, `--wasmchart-tooltip-border` (P20). One `<style id="wasmchart-tooltip-style">` is appended lazily on the first tooltip, with rules like `:where(.wasmchart-tooltip){background:var(--wasmchart-tooltip-bg,#ffffff);color:var(--wasmchart-tooltip-fg,#1f2328);border:1px solid var(--wasmchart-tooltip-border,#8c959f);padding:4px 8px;font:400 12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif}` and `:where([data-wasmchart-theme=dark] .wasmchart-tooltip)` with the dark fallbacks (`#0d1117`, `#e6edf3`, `#6e7681`) (P7). `theme` is only `'light' | 'dark'` with `'light'` when omitted (P6), so the attribute is always one of the two. The SDK sets `data-wasmchart-theme="light|dark"` on the container and follows `theme` changes; it never writes the custom properties itself. No CSP nonce handling. (junior default)
- `update({ tooltip: false })` removes the tooltip node; `update({ tooltip: true })` recreates it. Events fire either way.
- Applies identically to Canvas2D, WebGPU, WebGL2.

## API
```ts
export interface ChartItem {
  series: string | null;           // series id for line; null for histogram
  index: number;                   // original input row (X10) or bin index
  datum: LineDatum | HistogramBin;
  point: { x: number; y: number }; // CSS px in canvas coords (line vertex; bin top-centre, y(0) if empty)
}
export interface LineDatum { x: number | Date; y: number }
export interface HistogramBin { x0: number; x1: number; count: number; value: number }
export interface ChartPointerEvent extends ChartItem {
  type: 'hover' | 'click';
  items: ChartItem[];
  pointer: { x: number; y: number };
  nativeEvent: PointerEvent;
}
export interface ChartLeaveEvent { type: 'leave'; nativeEvent: PointerEvent | null }
export interface Chart {
  on(event: 'hover' | 'click', fn: (e: ChartPointerEvent) => void): () => void;
  on(event: 'leave', fn: (e: ChartLeaveEvent) => void): () => void;
}
```
Not breaking. No per-chart wasm exports; trimming unaffected.

## Acceptance criteria
Fixtures from `tests/fixtures/gen.ts` (X11: 640×400, light, `TZ=UTC`); public API and test wasm on the X15 fixture page (WART-56: `packages/conformance/page/`, whose Vite `resolve.alias` maps each package's glue to `packages/conformance/wasm/<pkg>.test.js`; the page then calls `init({ wasm: <url of <pkg>.test.wasm> })`; a release glue is never paired with a test wasm) (X7, X15). Tests find pixel positions from the hook's `svg()` output (point coordinates of the rendered scene).
- [ ] Playwright: 3-series line chart with a shared x grid; moving to a known point fires `hover` with the expected `series`, `index`, `datum`, `items.length === 3`.
- [ ] Playwright: a line with a NaN at index 5 never reports index 5; a series given unsorted x reports the original input index (X10).
- [ ] Native `cargo test`: a series with duplicate x gives one item, the lowest `source_index`.
- [ ] Playwright: in a container with computed `position: static`, the tooltip's containing block is the container (its `offsetParent` is the container).
- [ ] Playwright: after `update({ type: 'histogram', … })` on a hovered line chart (WART-36 new canvas), moving over a bin fires `hover` with a histogram datum.
- [ ] Playwright: histogram `bins: { thresholds: [0,10,20,30] }`: data x 15 → `datum.x0 === 10`, `datum.x1 === 20`; x 30 → last bin.
- [ ] Playwright: moving within one bin fires `hover` once; leaving the plot rect fires `leave` once.
- [ ] Playwright: click on a point fires `click` with the hover target; click outside the plot rect fires nothing.
- [ ] Playwright (`hasTouch: true`, `page.touchscreen.tap`): `hover` then `click` with the same target, in that order, with no `pointermove` sent.
- [ ] Playwright: `page.mouse.move` then `page.mouse.down/up` in the same frame gives `hover` before `click`.
- [ ] Vitest or Playwright: `clearHover(chart)` while hovered hides the tooltip and fires no event.
- [ ] Playwright: `.wasmchart-tooltip` is visible after hover and hidden after leave; a page rule `.wasmchart-tooltip{color:rgb(255,0,0)}` changes its colour; `--wasmchart-tooltip-bg: rgb(0, 128, 0)` on the container changes its background; with `theme: 'dark'` and no custom properties, its background is `rgb(13, 17, 23)`.
- [ ] Playwright: line tooltip has one row per series with the series name; for a datum on a tick, `.wasmchart-tooltip-x` equals that tick's label; histogram tooltip reads `[10, 20)`, and the last bin uses `]`.
- [ ] Playwright: with `tooltip: false`, no `.wasmchart-tooltip` exists after hover and `hover` still fires; `update({ tooltip: true })` brings it back.
- [ ] Playwright: after `setData` while hovered, the tooltip is hidden and no event fires until the next move.
- [ ] Unsubscribe stops further calls.
- [ ] All Playwright criteria for canvas and gpu, in `chromium-webgpu` and `chromium-webgl2` (T1).
- [ ] Native `cargo test`: line and histogram hit rules (nearest x, ties, gaps, unequal grids, bin edges, last bin closed).
- [ ] `cargo bench --bench hit_test` runs (10 series × 10k points; histogram 1,000 bins); numbers noted in `docs/perf/hit-test.md`. No wall-clock assertion in tests (X5).

## Testing
Native `cargo test` and a Criterion bench in `wasmchart-core`. Playwright specs in `packages/conformance/tests/` through the root config (T1), parametrised over package. Firefox/WebKit via WART-51. A non-gating project that cannot run (e.g. `chromium-webgpu` with no adapter) is handled per T1 and the section below, without asking.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] TSDoc on `on()` and event types
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Zoom, pan, brushing? → A: not in the MVP (repo: docs/decisions.md D14)
- Q: Time values in payloads? → A: `Date`; tooltip formatting follows `utc` (repo: docs/decisions.md D6)
- Q: Tooltip content, styling, turning it off? → A: P20; `tooltip` field owned by WART-12, no Rust spec change here (repo: docs/decisions.md P20, X2)
- Q: Number/date format? → A: P1/P2 via the axis formatters (repo: docs/decisions.md P1, P2)
- Q: Which `index` is reported? → A: the original input row, through `source_index` (repo: docs/decisions.md X10)
- Q: Hit-test speed check? → A: a bench and a `docs/perf/` note; no wall-clock assert (repo: docs/decisions.md X5)
- Q: `hit_test` shape; where hit rules live? → A: as in Behaviour; `ChartKind::hit` with default `None` plus `BuiltChart::hit` (junior default)
- Q: Line "same x" rule, distance cap, primary item? → A: exact equality, no cap, nearest pixel y, vertex only (junior default)
- Q: Histogram gap pixel, value, empty bins? → A: right bin; normalised value; `y(0)` (junior default)
- Q: Formatting arbitrary values? → A: axis precision + up to 2 decimals; finest single date format of the tick level; `%` for percent (junior default)
- Q: Tooltip theming mechanism? → A: `var()` fallbacks in an injected stylesheet + `data-wasmchart-theme` on the container (junior default)
- Q: Touch, pointercancel, click details? → A: as in Behaviour (junior default)
- Q: Stale target after data/layout changes? → A: cleared silently, tooltip hidden (junior default)
- Q: Tooltip placement, DOM, hidden state, stylesheet injection? → A: as in Behaviour (junior default)
- Q: Handler lifetime and errors? → A: on the JS handle; snapshot dispatch; `console.error` per failing handler (junior default)
- Q: Warnings? → A: none added; W100–W109 reserved (repo: docs/decisions.md X1)
- Q: Where does the test wasm come from? → A: WART-56's `pnpm build:wasm:test` / CI `test-wasm` artifact (repo: docs/decisions.md X15)
- Q: Dependencies? → A: every ticket whose deliverable is used (repo: docs/decisions.md T2)
- Q: Browser test layout? → A: root config, T1 projects (repo: docs/decisions.md T1)
- Q: Duplicate x within a series? → A: one item per series; first in sorted order, lowest `source_index` on ties (junior default, round 2)
- Q: Is the container a containing block? → A: set `position:relative` inline when computed `static`; not undone on destroy (junior default, round 2)
- Q: Pointer listeners after a type change? → A: moved to WART-36's new canvas via `onCanvasReplaced` (author, round 2)
- Q: What produces `hover` on a tap; order vs `click`? → A: `pointerdown` queues a hover hit-test; a pending hover is flushed before `click` (author, round 3)
- Q: How does WART-37 clear the hover on resize? → A: internal `clearHover(chart)` exported from `events.ts`; WART-37 calls it; no resize test here (author, round 3)
- Q: `items` order and top-level fields? → A: series order incl. primary; top-level = primary (junior default, round 3)
- Q: What does `destroy` remove? → A: tooltip node and listeners only (junior default, round 3)
- Q: Non-primary pointers, buttons, drags? → A: ignore `isPrimary === false`; only `button === 0` clicks; drag ≥ 5 px suppresses click only (junior default, round 3)
- Q: `hit_test` with no handle or no layout? → A: TS skips with no handle; Rust returns `null` with no layout (junior default, round 3)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Plan: interaction loop "pointer move → SDK → core.hit_test(x, y) on Scene index → ChartEvent { series, index, datum } → tooltip"; "DOM ownership: SDK owns DOM, resize, events, tooltip".

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: `hit_test` shape → junior default (X14)
- B2: which index is reported → X10
- B3: where hit rules live → junior default (X14)
- B4: line same-x rule → junior default (X14)
- B5: primary item choice → junior default (X14)
- B6: missing dependencies → T2
- B7: `tooltip` in the Rust spec → X2 (owned by WART-12)
- B8: formatting arbitrary values → junior default (X14)
- B9: tooltip theming → junior default (X14)
- B10: touch and pointer events → junior default (X14)
- B11: stale target after changes → junior default (X14)
- C1: tooltip placement → junior default (X14)
- C2: tooltip DOM → junior default (X14)
- C3: hidden state → junior default (X14)
- C4: stylesheet injection → junior default (X14)
- C5: pointer target and z-order → junior default (X14)
- C6: throttle and leave → junior default (X14)
- C7: histogram gap hit → junior default (X14)
- C8: 100k-point speed criterion → X5 (bench + `docs/perf/` note, no wall-clock assert)
- C9: `on()` handler lifetime → junior default (X14)
- C10: data-to-pixel in tests → junior default (X14)
- C11: docs and changeset → X12

### Round 2
Verdict: NOT READY (no blocking questions). All answers folded into the body and Decisions:
- C1: duplicate x → one item per series, first in sorted order, lowest `source_index` → junior default
- C2: container containing block → inline `position:relative` when `static` → junior default
- Cross-ticket: WART-36 round 2 builds a new canvas on type change; listeners move via `onCanvasReplaced`; tooltip hook uses `onSpecDomChange` (author)
- Assumptions made explicit: theme only light/dark; placement untested beyond the criteria; hover on primary change; tooltip anchored at `point`; non-finite y never shown; non-gating projects per T1

### Round 3
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: `pointerdown` queues hover; pending hover flushed before `click` → author (guess)
- B2: internal `clearHover(chart)`; WART-37 calls it after a layout-causing resize; no resize test here → author (guess); WART-37 edited to match
- C1: `items` in series order, top-level = primary → junior default
- C2: destroy removes tooltip node and listeners only → junior default
- C3: non-primary pointers ignored; drag suppresses click only → junior default
- C4: TS skips `hit_test` without a handle; Rust returns `null` without layout → junior default
- Assumptions made explicit: canvas-relative coordinates; HitCtx internals are the implementer's; events fire with tooltip off; duplicate-x ordering; no re-fire on same target; bench machine noted (D17); WebGPU criteria non-gating (T1); changeset canvas + gpu

### Round 4: READY
