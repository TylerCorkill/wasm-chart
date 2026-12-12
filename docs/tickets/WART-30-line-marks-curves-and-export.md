---
id: WART-30
title: Implement line marks with linear, step and monotone curves and the line chart export
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-30
depends-on: [WART-9, WART-10, WART-11, WART-12, WART-13, WART-14, WART-16, WART-17, WART-18, WART-19, WART-20, WART-21, WART-22, WART-24, WART-25, WART-27, WART-28, WART-29, WART-56]
---

## Why
This turns the line transform (WART-29) into a drawable chart in both packages: `impl ChartKind for Line`, path marks with three curves (flattened in the core, X6), dots for isolated points, the `line_build` wasm export and the JS `line` object. It is the first real chart through the registry (WART-28) and the conformance suite (WART-27). Solved when `register(line); createChart(el, { type: 'line', … })` draws in both packages, and the line scenes render the same on Canvas2D, WebGPU, WebGL2 and in the SVG snapshot.

## Scope
**In scope**
- `crates/wasmchart-core/src/charts/line.rs`: `pub struct Line; impl ChartKind for Line` (`common`, `axes`, `transform`/`domains` delegating to WART-29, `marks`).
- `crates/wasmchart-core/src/scene/`: add `Curve::Step` and `Curve::Monotone` to WART-16's scene `Curve`, `impl From<CurveKind> for Curve` (spec enum from WART-12), and extend `scene::flatten` for both (X6). Renderers are not changed.
- `crates/wasmchart-wasm/src/charts.rs`: `line_build`.
- `packages/api/src/charts/line.ts`: `export const line = /*#__PURE__*/ defineChart('line', (wasm) => wasm.line_build, { a11yName: 'Line chart' });`, re-exported from `@wasmchart/canvas` and `@wasmchart/gpu`.
- Snapshot tests `crates/wasmchart-render/tests/line.rs` (feature `testing`, X16), conformance cases `packages/conformance/cases/line/*.json`, browser spec `packages/conformance/tests/line.spec.ts`.
- `walk` added to WART-16's X11 generator (WART-16 owns `gen.rs`/`gen.ts` and their golden test): Rust `pub fn walk(&mut self, n: usize) -> Vec<f64>` on WART-16's generator, TS `export function walk(gen, n: number): Float64Array` in `tests/fixtures/gen.ts`, both built on WART-16's normal method. A committed `tests/fixtures/walk-golden.json` (`walk(20)` three times on one seed-42 generator, written by a small script `tests/fixtures/walk-golden.ts`) is checked by a Rust test and by `scripts/walk.test.mjs`, within 1e-10 absolute.
- Playground (WART-9): default spec becomes the `line-3x20` fixture with a `curve` select, replacing WART-28's error display.

**Out of scope**
- `Mark::Point` and its drawing in renderers: WART-16, WART-21/22/24 (A1). This ticket only emits it.
- Per-series colours, `series[i].color`, legend, `markers`: WART-31.
- Clipping marks to the plot rect: not done (domains cover all drawn points).
- Performance budgets: WART-32. Thick-line joins and dashes: WART-25 (used).
- Hover/tooltip and mapping hit indices back to input rows: WART-38 (X10). `update`/`setData`: WART-36.
- Setting `aria-label` from `a11yName`: WART-41. Area fill: post-MVP.

## Behaviour
**`ChartKind for Line`.** `Spec = LineSpec`, `Derived = LineDerived` (WART-12, WART-29). `common` → `&spec.common`. `axes` → x `{ scale: d.x_scale, utc: spec.x.utc.unwrap_or(false), title: spec.x.label, grid: spec.x.grid }`, y `{ scale: spec.y.scale.unwrap_or(Linear), utc: false, title: spec.y.label, grid: spec.y.grid }`. `legend` → default `None` (WART-31 implements it).

**Marks.** Coordinates are chart-space CSS px: `Pt { x: cx.x.map(x), y: cx.y.map(y) }` (the scales' ranges already sit on the plot rect, WART-28). For each series `s` in input order, for each run in order:
- Run of ≥ 2 points → `Mark::Path { pts, curve: Curve::from(spec.curve.unwrap_or(CurveKind::Linear)), stroke, hit: Some(HitRef { series: s, index: run.start }) }`.
- Run of exactly 1 point (an isolated point, P14) → `Mark::Point { at, radius: 3.0, style: PointStyle { fill: colour, stroke: None }, hit: Some(HitRef { series: s, index: run.start }) }`.
- `stroke = Stroke { color: theme.palette[0], width: theme.series_width /* 2 */, dash: None, join: Round, cap: Round, snap: false }`; `colour = theme.palette[0]`. WART-31 replaces `palette[0]` with per-series colours.
- `HitRef.index` is the drawing-order index into WART-29's `x`/`y` arrays (WART-16's index adds the vertex offset); WART-38 maps it to the input row through `source_index` (X10).
- A series with no runs emits nothing.

**Curves** (`scene::flatten(pts, curve) -> Cow<[Pt]>`, pixel space, X6):
- `Linear` (default, P9): `pts` unchanged.
- `Step` = step-after (P9): for each i < n−1 emit `(x_i, y_i)`, `(x_{i+1}, y_i)`; then `(x_{n−1}, y_{n−1})`. Example: `[(0,0),(1,1),(2,0)]` → `[(0,0),(1,0),(1,1),(2,1),(2,0)]`.
- `Monotone`: d3 `curveMonotoneX` maths (Fritsch–Carlson tangents, d3's endpoint slope rule), each interval's cubic Hermite sampled at 16 equal steps in t, so n points give `1 + 16·(n−1)` points. Two points → the straight segment sampled the same way. An interval with dx = 0 gets tangents of 0 at both ends (no NaN).
- Fewer than 2 points → returned unchanged.

**Edge cases.** Empty `series` or all points missing → axes only over `[0, 1]` (WART-28). One point in total → one dot; the domain is widened by WART-13. 1M points in one series → one path with 1M points; must render on all three backends (not timed).

**Test data (X11).** Default chart 640×400, light theme, `FixedMetrics`, `TZ=UTC`. `walk(n)`: y starts at 0 and adds one `normal()` per point, so the first value is the first normal. Each fixture uses a fresh seed-42 generator. Spec literals below are the canonical ones; Rust tests build datasets with `DataSet::from_columns` (`x`, `y` columns, `F64` unless stated) and pass the spec with `{ "$data": i }` slots; TS (`line.spec.ts`, playground) passes the same shape with inline columns `data: { x: Float64Array, y: Float64Array }` that WART-56's `extractData` turns into slots. No series has a `name`; `x.scale` is omitted unless shown.
- `line-3x20` (used by `line-linear`, `line-step`, `line-monotone`, and with no `curve` for the default test): datasets 0, 1, 2 = x `0..19`, y = `walk(20)` called three times in order on one generator.
  `{ "type": "line", "x": { "field": "x" }, "y": { "field": "y" }, "series": [ { "id": "a", "data": { "$data": 0 } }, { "id": "b", "data": { "$data": 1 } }, { "id": "c", "data": { "$data": 2 } } ] }`, plus `"curve": "linear" | "step" | "monotone"` for the three curve snapshots.
- `line-gaps`: dataset 0 = series `a`'s data from `line-3x20` with y[0], y[5], y[6], y[9], y[11], y[19] = NaN. Spec as `line-3x20` with only series `a`.
- `line-time-x`: dataset 0 = x Time column `Date.UTC(2026, 0, 1) + i · 86_400_000` (i 0..19), y = `walk(20)`. Spec as `line-gaps`.
- `line-log-y`: dataset 0 = x `0..19`, y = `10^(i/5)` with y[7] = 0. `{ "type": "line", "x": { "field": "x" }, "y": { "field": "y", "scale": "log" }, "series": [ { "id": "a", "data": { "$data": 0 } } ] }`.
- `line-empty`: no datasets; `{ "type": "line", "x": { "field": "x" }, "y": { "field": "y" }, "series": [] }`.
- `line-single-point`: dataset 0 = x `[0]`, y `[1]`; spec as `line-gaps`.
- `line-1m`: dataset 0 = x `0..999_999`, y = `walk(1_000_000)`; spec as `line-gaps`.

**Scene JSON snapshot:** call `insta::assert_binary_snapshot!("scene__<name>.json", bytes)` directly, using WART-21's settings helper if it exposes one, else the same `Settings` block (repo-root path, `prepend_module_to_snapshot(false)`).

**Conformance (author).** Chart conformance compares renderers on the chart's own scene: the native test writes the scene as an insta binary snapshot named `scene__<name>` with extension `.json` (insta settings as WART-21's harness: repo-root `tests/snapshots/`, `prepend_module_to_snapshot(false)`, X16), giving `tests/snapshots/scene__<name>.snap.json` (`Scene::to_json`, camelCase per X17, built with `FixedMetrics`), and each case file points WART-27's harness at it: `{ "name": "<name>", "width": 640, "height": 400, "dpr": [1, 2], "scene": "tests/snapshots/scene__<name>.snap.json" }`. Browser text metrics therefore never shift the plot rect between backends. The end-to-end `createChart` path is checked separately by `line.spec.ts`.

Renderers: Canvas2D, WebGPU, WebGL2, SVG (none changed).

## API
```rust
#[wasm_bindgen] pub fn line_build(h: &mut Handle, spec: JsValue) -> Result<(), JsValue> { h.build::<Line>(spec) }
pub enum Curve { Linear, Step, Monotone }     // scene enum (WART-16), JSON "linear" | "step" | "monotone"
impl From<CurveKind> for Curve { … }          // CurveKind = WART-12's spec enum
```
```ts
export const line: ChartDef<'line'>;
```
New public export `line` in both packages. `line_build` is referenced only from `line.ts` (trimming, X4). Only `charts.rs` changes in `wasmchart-wasm` (both builds get the export).

## Acceptance criteria
- [ ] `cargo test -p wasmchart-render --features testing --test line`: insta SVG snapshots `line-linear`, `line-step`, `line-monotone` (the 3 × 20 fixture), `line-gaps` (series `a` of the fixture with y[0], y[5], y[6], y[9], y[11] and y[19] set to NaN, so point 10 is isolated and drawn as a 3 px dot), `line-time-x`, `line-log-y` (y[7] drawn as a gap), `line-empty`, `line-single-point` — data and specs as in Test data. "3 px dot" means radius 3.0 (P14).
- [ ] A test asserts the SVG of the fixture with no `curve` equals `line-linear` byte for byte.
- [ ] A test asserts `line-log-y` produces exactly one `W010` warning; the SVG snapshot does not include it.
- [ ] The scenes of `line-linear`, `line-step`, `line-monotone`, `line-gaps` are written as `tests/snapshots/scene__<name>.snap.json`, and cases `packages/conformance/cases/line/<name>.json` (case `name` = `line-linear` etc.) pass on every T1 project within WART-27's default tolerance; WART-27's `conformance__<name>.snap`/`.snap.svg` files for these cases are committed. If a case misses the tolerance on a backend: no tolerance override and no renderer change; block per D12 and file the discrepancy against WART-21/22/24.
- [ ] `flatten` unit tests: the step example above; monotone on `[(0,0),(10,10),(20,0)]` has 33 points, all y within each interval's [min, max] ± 1e−4 px (samples computed in f64, cast to f32 at the end); 2 points → 17 collinear points; duplicate x → no NaN, all points within the interval; 0 and 1 point → unchanged.
- [ ] The series stroke in `line-linear`'s SVG has width `2` and colour `#0072B2`.
- [ ] Vitest: `line.a11yName === 'Line chart'`, `line.marker === 'wasmchart:chart:line'`; `register(line)` then `createChart` with a line spec calls `line_build` (fake wasm); `line` is exported from both package entry points.
- [ ] `packages/conformance/tests/line.spec.ts` (T1 projects, both packages, test wasm on the X15 fixture page with the X7 alias and `init({ wasm })`): `line-3x20` through `createChart` draws a canvas with at least one exact `#0072B2` pixel (element screenshot decoded, as WART-28's `canvas-clear.spec.ts`) and logs no console error; `line-1m` does the same with a 120 s test timeout.
- [ ] `walk-golden.json` is reproduced by both `walk` implementations within 1e−10.

## Testing
- Native: `crates/wasmchart-render/tests/line.rs` (feature `testing`, WART-21 harness, files `tests/snapshots/<name>.snap.svg`, X16), importing WART-16's generator with `#[path = "../../wasmchart-core/tests/common/gen.rs"] mod gen;`. Flatten unit tests in `crates/wasmchart-core/src/scene/`.
- Browser: `packages/conformance` cases and specs through the root Playwright config (T1); firefox/webkit non-gating until WART-51 (X13).
- TS: Vitest in `packages/api/tests/`.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Playground default spec: `line-3x20` (generated with `gen.ts`) with a select for `curve` (linear, step, monotone) that re-renders by replacing the container's child with a fresh div and calling `createChart` again (no `destroy` before WART-36)
- [ ] One changeset for `@wasmchart/canvas` and `@wasmchart/gpu`, bump `minor` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`), titled per C2, squash-merged once all required checks are green (D16)

## Decisions
- Q: Which packages? → A: Both, identical API (repo: docs/decisions.md D2)
- Q: How do curves reach renderers? → A: Step and monotone are flattened to polylines in the core (`scene::flatten`); renderers draw only polylines and are unchanged; monotone uses d3 `curveMonotoneX` with 16 segments per interval in pixel space (repo: docs/decisions.md X6)
- Q: One curve enum or two? → A: WART-12's spec `CurveKind` and WART-16's scene `Curve`, with `From<CurveKind> for Curve` (author)
- Q: Mark field names and stroke? → A: WART-16's (`stroke: Stroke`, `style: PointStyle`); stroke `{ palette[0], 2 px, no dash, Round join, Round cap, snap false }` (author; repo: docs/decisions.md P7, P8)
- Q: Clip to the plot rect? → A: No (author)
- Q: What is `HitRef.index`? → A: Drawing-order index; WART-38 maps it to input rows via `source_index` (repo: docs/decisions.md X10; author)
- Q: Default curve and meaning of step? → A: `'linear'`; step-after (repo: docs/decisions.md P9)
- Q: Isolated points? → A: A 3 px-radius dot in the series colour via `Mark::Point` (repo: docs/decisions.md P14, A1)
- Q: Snapshot location and feature? → A: `crates/wasmchart-render/tests/`, `--features testing`, files under repo-root `tests/snapshots/` (repo: docs/decisions.md X16)
- Q: Test data and defaults? → A: Shared mulberry32/Box–Muller generator, seed 42; 640×400, light, `FixedMetrics`, `TZ=UTC` (repo: docs/decisions.md X11)
- Q: How does chart conformance avoid browser text metrics? → A: Cases render the natively built scene JSON; `createChart` is checked by a separate browser spec (author)
- Q: Which `a11yName`? → A: `'Line chart'` (repo: docs/decisions.md P21; WART-28)
- Q: Monotone endpoints and short inputs? → A: d3 endpoint rule; 2 points straight; 0–1 points unchanged; dx = 0 gives zero tangents (junior default)
- Q: `line-default-curve` check? → A: A test comparing the two SVG strings (junior default)
- Q: Canonical fixture specs? → A: The literals in Test data (coordinator override, following the junior's guess)
- Q: Who owns the generator, and where is `walk`? → A: WART-16 owns `gen.rs`/`gen.ts`; this ticket adds `walk` to both with a Rust-vs-TS golden check (coordinator override)
- Q: A conformance case misses tolerance? → A: No override, no renderer change; block per D12 and file against the renderer ticket (coordinator override, junior's guess)
- Q: Pixel check, 1M timeout, dot size, monotone precision, committed conformance snapshots, scene snapshot call? → A: As in the acceptance criteria (junior default)
- Q: Playground example? → A: The 3-series fixture with a curve select (junior default)
- Q: Point coordinates? → A: Chart-space CSS px, through scales ranged on the plot rect (junior default)
- Q: Changeset? → A: Both packages, `minor` (repo: docs/decisions.md X12)
- Q: Dependencies? → A: Every ticket whose deliverable is used (repo: docs/decisions.md T2)
- Q: How are PRs merged? → A: Squash-merge on green from the Linear branch (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- d3-shape `curveMonotoneX` / `curveStepAfter` as reference maths.
- Plan: "Extension point" (`line_build`, `defineChart`), "MVP charts".

## Grooming log

### Round 1
- B1 curve delivery → flattened in core, no `CubicTo`, renderers unchanged (repo: docs/decisions.md X6; coordinator override)
- B2 `Curve` type → one scene enum with `From<CurveKind>` (coordinator override)
- B3 Mark field names → WART-16's names win (coordinator override)
- B4 clipping → none (coordinator override)
- B5 dependencies → full list per T2 (repo: docs/decisions.md T2; coordinator override)
- B6 `HitRef.index` → drawing-order index; WART-38 maps it via `source_index` (repo: docs/decisions.md X10; coordinator override)
- B7 conformance and 1M criteria → scene-snapshot cases plus `line.spec.ts`; X11 fixtures (repo: docs/decisions.md X11; coordinator override)
- C1 `ChartSpec::Line` tagging → WART-12's as is (repo: docs/decisions.md X2)
- C2 monotone endpoints → d3 `curveMonotoneX`, 16 segments (repo: docs/decisions.md X6)
- C3 duplicate x in monotone → tangent 0 (junior default)
- C4 snapshot location and naming → `tests/snapshots/<name>.snap.svg`, `testing` feature (repo: docs/decisions.md X16)
- C5 default curve → compared in a test (junior default)
- C6 playground → fixture data with a curve select (junior default)
- C7 changeset → both packages, `minor` (repo: docs/decisions.md X12)
- C8 re-export and `a11yName` → `'Line chart'` from `packages/api`, re-exported by both packages (author)
- C9 point coordinates → chart-space CSS px (repo: docs/tickets/WART-16-scene-marks-hit-index.md)
- C10 `line-log-y` warning → asserts one `W010` (junior default)

### Round 2
- B1 spec literals → one canonical literal per fixture in Test data (coordinator override)
- B2 generator and `walk` → WART-16 owns `gen.rs`/`gen.ts`; generator bullet and test dropped; `walk` added with a Rust-vs-TS golden check (coordinator override)
- B3 tolerance miss → block per D12, file against WART-21/22/24 (coordinator override)
- C1 pixel reading → element screenshot, exact `#0072B2` (junior default)
- C2 1M case → 120 s timeout, x 0..n−1, `walk(1_000_000)`, 640×400 (junior default)
- C3 dot size → radius 3.0 (junior default)
- C4 monotone precision → f64 then f32, 1e−4 px tolerance (junior default)
- C5 conformance snapshots → committed; case name = fixture name (junior default)
- C6 playground re-render → fresh div and new `createChart` (junior default)
- C7 dependencies → WART-10, 11, 17, 56 added (coordinator override)
- C8 scene snapshot → `assert_binary_snapshot!` directly with WART-21's settings (junior default)
- Restated X7 → `line.spec.ts` runs on the fixture page with the test-glue alias (repo: docs/decisions.md X7)

### Round 3: READY
