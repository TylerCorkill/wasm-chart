---
id: WART-34
title: Implement the histogram chart with count, density and percent
status: ready
groomed: 2026-12-11, 2 rounds
tracker: https://linear.app/theboiler/issue/WART-34
depends-on: [WART-9, WART-12, WART-13, WART-16, WART-17, WART-18, WART-19, WART-20, WART-21, WART-22, WART-24, WART-27, WART-28, WART-30, WART-33]
---

## Why
The second MVP chart: it turns WART-33's bins into rect marks with y as count, density or percent, behind `histogram_build` and the JS `histogram` object, in both packages. With the line chart it exercises every shared stage (plan "MVP charts"). Solved when snapshots and conformance cases pass on all backends.

## Scope
**In scope**
- `crates/wasmchart-core/src/charts/histogram.rs`: `pub struct Histogram; impl ChartKind for Histogram` (`common`, `axes`, `transform` → WART-33's `bin` + normalize, `domains`, `marks`).
- Percent tick suffix, threaded through three shared places:
  - WART-28: `AxisOptions` gains `tick_suffix: Option<String>` (default `None`), and `build` passes it on.
  - WART-18: `LayoutInput` gains `x_tick_suffix: Option<&'a str>` and `y_tick_suffix: Option<&'a str>`; `compute_layout` appends the suffix to the labels from `tick_labels` before measuring, so the y axis is wide enough for `100%`.
  - WART-19: `axis_ticks` gains a last parameter `tick_suffix: Option<&str>`, appended to every `Tick.label` after WART-13's formatting and before the overlap halving, so overlap uses suffixed widths; `axis_marks` and `grid_marks` receive the suffixed ticks unchanged. Existing callers pass `None`.
- `crates/wasmchart-wasm/src/charts.rs`: `histogram_build`.
- `packages/api/src/charts/histogram.ts`: `export const histogram = /*#__PURE__*/ defineChart('histogram', (wasm) => wasm.histogram_build, { a11yName: 'Histogram' });`, re-exported from both packages.
- Snapshots `crates/wasmchart-render/tests/histogram.rs`, conformance cases `packages/conformance/cases/histogram/*.json`, browser spec `packages/conformance/tests/histogram.spec.ts`, a playground example.

**Out of scope**
- `HistogramSpec`, `AxisSpec`, `Normalize`, `BinsSpec` and their validation strings (e.g. `data: missing column "values"`, `x.normalize: only valid on y`, `x.scale: histograms support only "linear"`): WART-12 (X2).
- Binning, bin validation and binning warnings (W020–W022): WART-33.
- Hover with bin edges and count, tooltip: WART-38. Binning performance: WART-35.
- Stacked/grouped histograms (D14); log axes (rejected by WART-12). `update`/`setData`: WART-36.
- Setting `aria-label` from `a11yName`: WART-41.

## Behaviour
**Spec** (WART-12's `HistogramSpec`): `{ type: 'histogram', title?, theme?, data: { values }, bins?, x?: { label?, grid? }, y?: { label?, grid?, normalize? } }`. `normalize` default `'count'` (P19). `bins` default Freedman–Diaconis (P15, WART-33). Axis titles are only the user's `label`s; there are no default axis titles. `grid` follows P5 (WART-19 default). Other `AxisSpec` fields are WART-12's to accept or reject.

**`ChartKind for Histogram`.** `common` → `&spec.common`. `axes` → x `{ scale: Linear, utc: false, title: x.label, grid: x.grid, tick_suffix: None }`, y `{ scale: Linear, utc: false, title: y.label, grid: y.grid, tick_suffix: Some("%") if normalize is percent }`. `legend` → `None`.

**Transform.** Values = column `values` of `data[spec.data.index]`. `bin(values, spec.bins.as_ref())` (WART-33), then per bin, with `total = Binned.total`:
- `count`: `counts[k]`.
- `density`: `counts[k] / (total · (e_{k+1} − e_k))` (numpy `density=True`).
- `percent`: `100 · counts[k] / total`; y tick labels end in `%` (P19).
- `total == 0` → every value 0. WART-33's warnings pass through `Transformed.warnings` (printed by WART-28, D22). This ticket adds no warning codes (W030–W039 stay reserved, X1).

**Domains.** `Domains { x: Some((e_0, e_n)), y: Some((0, max)) if max > 0 else Some((0, 1)), nice_x: false, nice_y: true }`. The x scale is exactly the outer bin edges; y always starts at 0 (P10) and is niced as usual.

**Marks.** One `Mark::Rect` per bin with value > 0, `fill: Fill { color: theme.palette[0] }` (P8), `hit: Some(HitRef { series: 0, index: k })`.
- Horizontal: raw pixel width `w = x(e_{k+1}) − x(e_k)`; if `w ≥ 2`, the rect spans `x(e_k) + 0.5` to `x(e_{k+1}) − 0.5`, giving a 1 px gap between neighbours (P19) and a 0.5 px inset at the outer edges; if `w < 2`, no inset.
- Vertical: `y(0)` to `y(value)`, no minimum height.
- Bins with value 0 get no mark (WART-38 hit-tests bins by x).

**Edge cases.** Empty or all non-finite values → x `[0, 1]` (numpy outer edges, one bin), y `[0, 1]`, no rects, one W020 if values were dropped. All-equal values → `[v − 0.5, v + 0.5]` and the method's bin count. 1M values must work (timing is WART-35).

**Test data (X11).** 640×400, light theme, `FixedMetrics`, generator seeded 42. `normal1000` = 1000 `normal()` draws.

**Conformance.** As in WART-30: the native test writes `tests/snapshots/scene__<name>.snap.json`, and the case files point WART-27's harness at it.

Renderers: Canvas2D, WebGPU, WebGL2, SVG (none changed).

## API
```rust
#[wasm_bindgen] pub fn histogram_build(h: &mut Handle, spec: JsValue) -> Result<(), JsValue> { h.build::<Histogram>(spec) }
pub struct HistogramDerived { pub binned: Binned, pub values: Vec<f64> /* per bin, after normalize */, pub normalize: Normalize }
// WART-18: LayoutInput { …, pub x_tick_suffix: Option<&'a str>, pub y_tick_suffix: Option<&'a str> }
// WART-19: pub fn axis_ticks(axis, layout, scale, style, measure, tick_suffix: Option<&str>) -> Vec<Tick>
```
```ts
export const histogram: ChartDef<'histogram'>;
```
New public export `histogram` in both packages; `histogram_build` is referenced only from `histogram.ts` (X4).

## Acceptance criteria
- [ ] `cargo test -p wasmchart-render --features testing --test histogram` (X16): insta SVG snapshots `histogram-default` (`normal1000`, no `bins`, no `normalize`), `histogram-count`, `histogram-density`, `histogram-percent` (`normal1000`, `bins: { count: 20 }`; percent tick labels end in `%`), `histogram-thresholds` (`[−3, −1, −0.5, 0, 0.5, 1, 3]`), `histogram-narrow-bins` (`normal1000`, `bins: { count: 400 }`, bars < 2 px with no gap), `histogram-empty`, `histogram-all-equal` (five × 3.0), `histogram-with-nan` (`normal1000` with 10 NaN); all light, plus `histogram-count-dark`.
- [ ] Scene test on `histogram-count`: adjacent rects satisfy `next.x − (prev.x + prev.w) == 1.0` within 1e−4; the first rect's `x == x(e_0) + 0.5`; x scale domain equals `[e_0, e_n]` exactly.
- [ ] Unit tests: density × widths sums to 1 within 1e−12; percent sums to 100 within 1e−9; all-zero values give y domain `(0, 1)`; `histogram-with-nan` yields exactly one W020 warning.
- [ ] WART-18 test: a y axis with `y_tick_suffix: Some("%")` is wider than without; WART-19 test: labels end in `%`.
- [ ] Scenes of `histogram-count`, `histogram-thresholds`, `histogram-percent` written as `tests/snapshots/scene__<name>.snap.json`; cases pass on every T1 project within WART-27's default tolerance.
- [ ] Vitest: `histogram.a11yName === 'Histogram'`, `histogram.marker === 'wasmchart:chart:histogram'`; `register(histogram)` then `createChart` calls `histogram_build` (fake wasm); exported from both packages; a fake handle returning the same W020 warning on two builds of the same chart object gives exactly one `console.warn`.
- [ ] Without `register(histogram)`, `createChart` with `type: 'histogram'` throws WART-28's error.
- [ ] `packages/conformance/tests/histogram.spec.ts` (T1 projects, both packages, real wasm): `normal1000` through `createChart` draws a canvas with at least one `#0072B2` pixel and no console error.

## Testing
Native snapshots in `crates/wasmchart-render/tests/histogram.rs` (feature `testing`, WART-21 harness, files under `tests/snapshots/`, generator via `#[path]` as in WART-30); WART-18/19 unit tests in their modules; conformance through WART-27 and the T1 Playwright projects (firefox/webkit non-gating until WART-51, X13); Vitest in `packages/api/tests/`.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Playground example "histogram" next to the line example, `normal1000` with default settings
- [ ] One changeset for `@wasmchart/canvas` and `@wasmchart/gpu`, bump `minor` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`), titled per C2, squash-merged once all required checks are green (D16)

## Decisions
- Q: Which packages? → A: Both, identical API (repo: docs/decisions.md D2)
- Q: Default `y.normalize`, percent ticks, bar gap? → A: `'count'`; `%` suffix; 1 px gap (repo: docs/decisions.md P19)
- Q: Does y start at zero? → A: Always for histograms (repo: docs/decisions.md P10)
- Q: Default bins? → A: Freedman–Diaconis, Sturges if IQR 0 (repo: docs/decisions.md P15)
- Q: Bar colour? → A: `palette[0]` `#0072B2` (repo: docs/decisions.md P8)
- Q: Missing-column error and other spec rules? → A: WART-12's strings, e.g. `data: missing column "values"` (repo: docs/decisions.md X2)
- Q: y domain when every bin is 0, and is y niced? → A: `domains` returns `(0, 1)` when max is 0, else `(0, max)`; y niced as usual (author)
- Q: Is x niced? → A: No; `Domains.nice_x = false`, added to WART-28 for this (author)
- Q: Default axis titles? → A: None; only user labels (author)
- Q: How is the `%` suffix added? → A: `AxisOptions.tick_suffix` (WART-28), `LayoutInput.{x,y}_tick_suffix` (WART-18) and an `axis_ticks` parameter (WART-19), so layout and overlap use suffixed labels (author)
- Q: Warning codes? → A: None new; W030–W039 reserved (repo: docs/decisions.md X1)
- Q: Warning output? → A: `console.warn` in all builds, deduped per chart (repo: docs/decisions.md D22, X1)
- Q: Which `a11yName`? → A: `'Histogram'` (repo: docs/decisions.md P21; WART-28)
- Q: Test data and snapshots? → A: X11 generator, seed 42; snapshots via WART-21's `testing` feature (repo: docs/decisions.md X11, X16)
- Q: Bars < 2 px wide? → A: No gap; measured on the raw pixel width; inset applies to outer edges too (author; junior default)
- Q: Density formula and `total`? → A: numpy `density=True`, `total = Binned.total` (author; junior default)
- Q: Sub-pixel bar heights? → A: Drawn as computed (junior default)
- Q: Vitest dedup test? → A: Fake wasm, same chart, same warning twice → one warn (junior default)
- Q: Changeset? → A: Both packages, `minor` (repo: docs/decisions.md X12)
- Q: Dependencies? → A: Every ticket whose deliverable is used (repo: docs/decisions.md T2)
- Q: How are PRs merged? → A: Squash-merge on green from the Linear branch (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Plan: "MVP charts" (histogram), "Developer API" (histogram spec), "Extension point".

## Grooming log

### Round 1
- B1 all-zero y domain → `(0, 1)`; y niced as usual (coordinator override)
- B2 x nice → off via `Domains.nice_x = false` (coordinator override)
- B3 default axis titles → none (coordinator override)
- B4 `%` suffix → `tick_suffix` through WART-28 `AxisOptions`, WART-18 `LayoutInput`, WART-19 `axis_ticks`; WART-18/19 Notes updated (coordinator override)
- B5 dependencies → full list per T2 (repo: docs/decisions.md T2)
- B6 dedup test → fake wasm, same chart, same warning twice → one warn (junior default)
- B7 data and size → X11, 640×400 (repo: docs/decisions.md X11)
- C1 accepted fields → WART-12's (repo: docs/decisions.md X2)
- C2 invalid `y.normalize` → WART-12's serde error (repo: docs/decisions.md X2)
- C3 `total` → `Binned.total` (junior default)
- C4 sub-pixel bars → drawn as computed (junior default)
- C5 playground → "histogram" example, `normal1000` (junior default)
- C6 changeset → both packages, `minor` (repo: docs/decisions.md X12)
- C7 narrow-bin rule → raw pixel width (junior default)
- Missing-column error is WART-12's `data: missing column "values"` (repo: docs/decisions.md X2; (coordinator override)); warning codes none, W030–W039 reserved (repo: docs/decisions.md X1; (coordinator override))

### Round 2: READY
