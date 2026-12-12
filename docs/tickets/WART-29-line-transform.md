---
id: WART-29
title: Implement line transform: multi-series, sort check and gaps
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-29
depends-on: [WART-11, WART-12, WART-13, WART-14, WART-28]
---

## Why
The line chart (WART-30) needs its data-space stage: per-series x/y arrays pulled from the DataSets, contiguous runs split at missing values, x ordering, the resolved x scale kind, and the x/y domains for the shared scales. The plan requires that "NaN or null breaks the line instead of drawing to zero". Solved when native tests show correct runs, ordering, warnings and domains for multi-series, gappy, unsorted, log-axis and degenerate inputs.

## Scope
**In scope**
- `crates/wasmchart-core/src/charts/line.rs`: `LineDerived`, `SeriesLine`, and the free functions `transform`, `domains` and `resolve_x_scale`. WART-30 wraps them in `impl ChartKind for Line`.
- `crates/wasmchart-core/src/charts/line_validate.rs`: the line rules unique to this ticket (below), called as the last statement of WART-12's `Validate for LineSpec` (add one call there; no other change to WART-12's code). Every WART-12 error therefore wins, and `validate_line` may assume WART-12's checks passed (columns exist, no Str columns, unique ids).
- Warning constant `pub const LOG_NON_POSITIVE: &str = "W010";` in `crates/wasmchart-core/src/warnings.rs`, and its row in `docs/warnings.md` (create the file with X1's table if it does not exist yet).

**Out of scope**
- Spec types, field names and WART-12's validation rules and strings (missing column, duplicate id, Str columns, `y.scale: "time"`, `utc` rules, `normalize` on a line): WART-12 owns them (X2). This ticket uses `LineSpec`, `AxisSpec`, `SeriesSpec`, `DataSlot`, `CurveKind`, `ScaleKind` as they are.
- Marks, curves, isolated-point dots, `line_build`, JS `line`, and `ChartKind::axes`: WART-30.
- Colours, legend, markers: WART-31. Downsampling (LTTB): post-MVP.
- `setData`: WART-36. Hover and mapping hit indices to input rows: WART-38 (X10).
- Column ingest (null → NaN, length checks): WART-11/WART-56.
- Scales, `nice`, degenerate-domain widening, empty-domain fallback: WART-13/14 and WART-28's `build`.

## Behaviour
**Inputs.** `spec: &LineSpec` (already validated, WART-12 plus the rules below), `data: &[DataSet]`. Series *i* reads its columns from `data[spec.series[i].data.index]`: x from column `spec.x.field`, y from `spec.y.field`, both as `f64` (Time columns are epoch ms; null arrives as NaN).

**Defaults.**
- x scale (P11), `resolve_x_scale(spec, data) -> ScaleKind`: if `x.scale` is set, use it; accepted with either column kind, including `log` on a Time column. If omitted: `Time` when every series' x column is a Time column, `Linear` when none is, and `Linear` when `series` is empty. Mixed kinds with `x.scale` omitted is a validation error (below).
- y scale: `y.scale` or `Linear`.
- `y.zero` (P10): default `false`; applies only when the y scale is linear; ignored on a log y axis. `x.zero` is ignored (no error).

**Validation rules added here** (`line_validate.rs`; the empty-id rule is checked for all series first, then the mixed-kind rule, each in series order; `SpecError { path, message }`):
- `series[i].id` empty → path `series[i].id` (actual index), message `must not be empty`.
- `x.scale` omitted and the x column kinds differ between series → path `series[i].data.<x.field>` for the first series whose kind differs from `series[0]`, message `column type differs from series[0]; set x.scale`.

**Transform**, per series in input order:
1. Order check (P13): are the finite x values non-decreasing in input order, compared with `f64::total_cmp` (the same comparator as the sort, so `[0.0, -0.0]` counts as unsorted and becomes `[-0.0, 0.0]`)?
   - Yes: keep input order; `source_index = None`. A point with non-finite x stays in place as a missing point.
   - No: drop the points with non-finite x, stable-sort the rest by x (index permutation, `f64::total_cmp`), `source_index = Some(original row per point)`. No error, no warning. Duplicate x keep input order.
2. A point is *missing* if its x or y is non-finite (NaN, ±Inf, null), or (P12) its x is ≤ 0 on a log x axis or its y is ≤ 0 on a log y axis.
3. `runs`: maximal ranges of consecutive non-missing points, as index ranges into `x`/`y`. Runs never connect across a missing point. In the sorted-input case `x`/`y` keep the missing slots (arrays as long as the input); in the unsorted case they hold only the finite-x points, and points with missing y stay in them as gaps.
4. Log-axis warning (P12): `k` = number of points, across all series, whose x and y are both finite and that are ≤ 0 on at least one log axis; each point counts once. If `k > 0`, exactly one warning for the build: `ChartWarning { code: LOG_NON_POSITIVE, path, message: "<k> values ≤ 0 on a log axis drawn as gaps" }`, `path` = `"x"`, `"y"` or `"x, y"` depending on which axes had such points.
- A series with no runs still yields a `SeriesLine` with empty `runs`.
- Design constraint (not tested here; WART-32 measures it): O(n) passes, no per-point allocation except the sort permutation; the sort only runs when needed.

**Domains** (`domains`): x = [min, max] of x over the points that are inside runs, across all series; y likewise. With `y.zero` on a linear y axis, y is extended to include 0. No points in runs → `None` for that axis (WART-28 then uses `[0, 1]` or `[1, 10]`). One point or all-equal values → `Some((v, v))`, widened later by WART-13's `nice`. Returned as `Domains::new(x, y)` (nice on both axes).

Renderers: none (data space only).

## API
```rust
pub struct LineDerived { pub series: Vec<SeriesLine>, pub x_scale: ScaleKind }
pub struct SeriesLine {
    pub x: Vec<f64>, pub y: Vec<f64>,           // drawing order
    pub runs: Vec<std::ops::Range<usize>>,       // indices into x/y
    pub source_index: Option<Vec<u32>>,          // None iff input order was kept
}
pub fn resolve_x_scale(spec: &LineSpec, data: &[DataSet]) -> ScaleKind;
pub fn transform(spec: &LineSpec, data: &[DataSet]) -> Result<Transformed<LineDerived>, ChartError>;
pub fn domains(spec: &LineSpec, d: &LineDerived) -> Domains;
pub(crate) fn validate_line(spec: &LineSpec, data: &[DataSet]) -> Result<(), SpecError>;
```
Series id and name stay in the spec (`spec.series[i]`); `LineDerived.series[i]` lines up with it. `transform` assumes a validated spec and returns `ChartError::Internal` only on a bug. `Transformed`, `Domains`, `ChartError`, `ChartWarning` are WART-28's.

## Acceptance criteria
- [ ] Two series with different lengths and x ranges → two `SeriesLine`s in input order; the x domain spans both.
- [ ] `y = [1, NaN, 3, 4, null, 6]` (sorted x) → runs `[0..1, 2..4, 5..6]`; ±Inf in y is treated as missing.
- [ ] Unsorted `x = [3, 1, 2, 1]` → x `[1, 1, 2, 3]`, the two `1`s in input order, `source_index = Some([1, 3, 2, 0])`, no warning.
- [ ] Sorted `x = [1, NaN, 3, 4]` → runs `[0..1, 2..4]`, `source_index = None`; unsorted input with a NaN x drops that point and `source_index` omits its row.
- [ ] Domains use run points only: `x = [0, 100, 2]` (unsorted) with `y = [1, NaN, 3]` → x domain `(0, 2)`.
- [ ] Log y with `y = [1, 0, −2, 4]` → runs `[0..1, 3..4]` and one warning with code `"W010"`, path `"y"`, message `2 values ≤ 0 on a log axis drawn as gaps`; adding a second series with one more ≤ 0 point gives one warning with `3`; log x and log y with one point ≤ 0 on both → `k = 1`, path `"x, y"`.
- [ ] `resolve_x_scale`: all Time columns → `Time`; all f64 → `Linear`; `series: []` → `Linear`; explicit `log` on a Time column → `Log`.
- [ ] `y.zero` omitted with y in [5, 10] → (5, 10); `y.zero: true` → (0, 10); y in [−10, −5] with zero → (−10, 0); log y with zero → unchanged.
- [ ] All values missing, or `series: []` → `None`; a single point → `Some((v, v))`.
- [ ] Validation: an empty id gives `series[1].id: must not be empty`; mixed Time/f64 x columns with `x.scale` omitted give `series[1].data.t: column type differs from series[0]; set x.scale`; the same with `x.scale: 'linear'` is valid.
- [ ] `docs/warnings.md` has the row `| W010 | <k> values ≤ 0 on a log axis drawn as gaps | a line point is ≤ 0 on a log axis | WART-29 |`.

## Testing
Native `cargo test -p wasmchart-core charts::line`, table-driven tests in `line.rs` and `line_validate.rs`. Validation tests go through WART-12's deserialize-and-validate entry so paths are real. Data built in tests with small hand-built `DataSet::from_columns`; no large-input test and no use of `gen.rs`. No wall-clock assertions (X5).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] One changeset for `@wasmchart/canvas` and `@wasmchart/gpu`, bump `minor` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`), titled per C2, squash-merged once all required checks are green (D16)

## Decisions
- Q: Which spec types and validation strings does this ticket use? → A: WART-12's types and strings as they are; only rules unique to this ticket are added, in their own module (repo: docs/decisions.md X2)
- Q: How does a series find its columns? → A: `&[DataSet]`, indexed by the series' `DataSlot` (repo: docs/decisions.md X2)
- Q: Default `x.scale`? → A: `'time'` for a time column, else `'linear'` (repo: docs/decisions.md P11)
- Q: Default `y.zero`? → A: `false` for line charts (repo: docs/decisions.md P10)
- Q: Values ≤ 0 on a log axis? → A: Gap, with one warning (repo: docs/decisions.md P12)
- Q: Unsorted x? → A: Stable sort, no error, no warning; duplicates keep input order (repo: docs/decisions.md P13)
- Q: Warning code and constant? → A: `LOG_NON_POSITIVE = "W010"`, from WART-29's range W010–W019 (repo: docs/decisions.md X1)
- Q: What does `k` count? → A: Points with both coordinates finite that are ≤ 0 on at least one log axis, across all series, each once (author)
- Q: Do points outside runs count toward domains? → A: No; domains come from points in runs only (author)
- Q: Domain with no finite data, and zero-width domains? → A: `None` here; WART-28 applies `[0, 1]`/`[1, 10]`; WART-13's `nice` widens `[v, v]` (author; repo: docs/tickets/WART-13-linear-log-scales.md)
- Q: Points with non-finite x? → A: Gaps in already-sorted data; dropped before sorting otherwise (author)
- Q: Does the mixed-column-kind error apply with an explicit `x.scale`? → A: No; explicit scales accept either column kind, `log` on Time included; `series: []` defaults to linear (junior default)
- Q: `x.zero`, and `y.zero` on log? → A: `x.zero` ignored; `y.zero` applies whenever y is linear (junior default)
- Q: Is the y scale resolved in `LineDerived`? → A: No; it is read from the spec, default linear (junior default)
- Q: Do `x`/`y` keep missing slots? → A: Yes in the sorted case; in the unsorted case only finite-x points remain (junior default)
- Q: `source_index` semantics? → A: `None` iff input order was kept (junior default)
- Q: Speed test? → A: None in `cargo test`; speed is only checked through the budget system (repo: docs/decisions.md X5)
- Q: Dependencies not merged yet? → A: Wait; never stub (repo: docs/decisions.md C9, T2)
- Q: How are PRs merged? → A: Squash-merge on green from the Linear branch (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Plan: "MVP charts" (line features), "Developer API" (line spec example), "Pipeline" (stage 4).
- A zero-row series gives empty x, y and runs, with source_index = None.

## Grooming log

### Round 1
- B1 spec types → WART-12's types; this ticket adds only its unique rules (repo: docs/decisions.md X2; coordinator override)
- B2 overlapping validation → WART-12's strings win; two new rules here (repo: docs/decisions.md X2; coordinator override)
- B3 transform input → `&[DataSet]` (coordinator override)
- B4 domain definition → from points in runs only (coordinator override)
- B5 `k` → each point counted once across all series; code `W010` (repo: docs/decisions.md X1; coordinator override)
- B6 `x.scale` default with mixed kinds → explicit scale required, error string fixed (junior default)
- C1 1M-point speed test → removed; no wall-clock asserts (repo: docs/decisions.md X5; coordinator override)
- C2 `x.zero` / `y.zero` → `x.zero` ignored; `y.zero` only on linear y (junior default)
- C3 `y_scale` → read from the spec by WART-28's `axes` (junior default)
- C4 `runs` vs missing points → documented: x/y keep gaps when sorted (junior default)
- C5 `source_index` → `Some` whenever input was unsorted (junior default)
- C6 warnings.md columns → X1 table format (repo: docs/decisions.md X1)
- C7 unmerged deps → wait, never stub (repo: docs/decisions.md C9)

### Round 2
- C1 where `validate_line` runs → last statement of WART-12's `Validate`; WART-12 errors win; empty-id rule before mixed-kind (junior default)
- C2 order-check comparator → `f64::total_cmp`, same as the sort (junior default)
- C3 large-input test and `gen.rs` → neither; O(n) is a design constraint (junior default)

### Round 3: READY
