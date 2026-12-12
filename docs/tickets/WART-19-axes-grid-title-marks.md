---
id: WART-19
title: Generate axes, gridlines and title as marks
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-19
depends-on: [WART-13, WART-16, WART-17, WART-18, WART-21, WART-27]
---

## Why
Stage 7 shared part: axes, tick labels, gridlines, axis titles and the chart title are the same for every chart, so they are generated once as Scene marks from the scales and the layout. Solved when an empty chart with axes is generated as a Scene, snapshot-tested as SVG, and matches the hand-written fixture `tests/fixtures/empty-axes.scene.json` that the renderers and conformance suite draw (or replaces it in the same PR).

## Scope
**In scope**
- `crates/wasmchart-core/src/guide/{mod.rs, axis.rs, grid.rs, title.rs, style.rs}`.
- `crates/wasmchart-core/src/guide/fixture.rs`: `empty_chart(...)` building a whole empty-chart Scene (layout + scales + guides).
- `crates/wasmchart-core/examples/dump_scenes.rs` writing the generated scene to `tests/fixtures/empty-axes.scene.json`.
- SVG snapshot `empty-chart` through WART-21's harness, in `crates/wasmchart-render/tests/empty_chart.rs` (X16), calling `wasmchart_core::guide::fixture::empty_chart`.

**Out of scope**
- Legend marks (WART-31). Series/data marks (WART-30, WART-34).
- Theme values: WART-20 comes after this ticket (it depends on it). Here `GuideStyle::test_fixture()` holds exactly the light-preset values from WART-20's table (axis/tick `#8c959f` 1 px, grid `#e6e8eb` 1 px solid, tick labels 12/400 `#59636e`, axis titles 12/500 `#1f2328`, title 14/600 `#1f2328`, tick length/padding 4, min label gap 8, min tick spacing 80 x / 40 y); WART-20 asserts `Theme::light().guide_style() == GuideStyle::test_fixture()`.
- Reading `x.grid`/`y.grid` from a spec (the chart builds pass them in, WART-30/34); the spec fields exist from WART-12.
- Hover/tooltip (WART-38).

## Behaviour
```rust
pub struct GuideStyle {                 // CSS px; filled from theme by WART-20
    pub axis: Stroke, pub tick: Stroke, pub grid: Stroke,
    pub tick_length: f32, pub tick_padding: f32,
    pub tick_label_font: Font, pub tick_label_color: Color, pub min_label_gap: f32,
    pub axis_title_font: Font, pub axis_title_color: Color,
    pub title_font: Font, pub title_color: Color,
    pub min_tick_spacing_x: f32, pub min_tick_spacing_y: f32,
}
pub struct GridOptions { pub x: bool, pub y: bool }
impl Default for GridOptions { fn default() -> Self { GridOptions { x: false, y: true } } } // P5
/// Final tick set for an axis, after overlap halving. Both axis_marks and grid_marks use it.
pub fn axis_ticks(axis: AxisId, layout: &Layout, scale: &dyn ContinuousScale,
                  style: &GuideStyle, measure: &dyn TextMeasure) -> Vec<Tick>;
pub struct AxisMarks { pub lines: Vec<Mark>, pub text: Vec<Mark> } // lines = domain line + ticks; text = labels + axis title
pub fn axis_marks(axis: AxisId, layout: &Layout, scale: &dyn ContinuousScale, ticks: &[Tick],
                  title: Option<&str>, style: &GuideStyle) -> AxisMarks;
pub fn grid_marks(layout: &Layout, x: &dyn ContinuousScale, y: &dyn ContinuousScale,
                  x_ticks: &[Tick], y_ticks: &[Tick], grid: GridOptions, style: &GuideStyle) -> Vec<Mark>;
pub fn empty_chart(size: Size, x_domain: [f64; 2], y_domain: [f64; 2], title: Option<&str>,
                   x_title: Option<&str>, y_title: Option<&str>, grid: GridOptions,
                   guide: &GuideStyle, layout: &LayoutStyle, measure: &dyn TextMeasure,
                   background: Color) -> Scene; // in guide::fixture
pub fn title_marks(layout: &Layout, title: Option<&str>, style: &GuideStyle) -> Vec<Mark>;
pub fn tick_count(axis_len_px: f32, min_spacing: f32) -> usize; // max(2, floor(len / spacing))
```
- **Gridlines** (P5): horizontal (y) gridlines on, vertical (x) gridlines off by default; `x.grid` / `y.grid` booleans override (the caller converts `Option<bool>` from the spec into `GridOptions`, falling back to `Default`). One gridline per tick, across the full plot, skipping a gridline within 0.5 px of the axis line.
- **Mark order** in a full chart: grid → (chart marks) → axis lines and ticks → text. Grid and axis/tick `Line` marks have `stroke.snap = true`.
- Axis domain line along the plot edge; tick marks outward (`tick_length`); labels `tick_padding` beyond the tick. x labels `Anchor { h: Middle, v: Top }`; y labels `Anchor { h: End, v: Middle }`; role `TickLabel`.
- **Overlap avoidance (x)**: if any two adjacent x labels are closer than `min_label_gap` (measured widths), halve the tick count and retry, down to 2 ticks; if 2 still overlap, keep them.
- **Axis titles**: y title rotated −90° (`rotate_deg: -90.0`), centred on the plot's vertical centre, `Anchor { h: Middle, v: Middle }`; x title centred under the x axis; role `AxisTitle`.
- **Title** (P3): `Anchor { h: Start, v: Top }` at `(layout.title.x, layout.title.y)`, i.e. left-aligned over the plot rect; role `Title`.
- Degenerate layout (zero plot rect) → no guide marks. Ticks outside the plot after rounding are dropped.
- `empty_chart(size, x_domain, y_domain, title, x_title, y_title, grid, style, layout_style, measure, background) -> Scene` uses nice'd `LinearScale`s. Generated fixture parameters: 640×400, x `[0, 100]`, y `[0, 1]`, title `Empty chart`, x title `x`, y title `y`, default grid, `FixedMetrics`, background `#ffffff`.

Renderers: produces Scene only; drawn by SVG (WART-21), Canvas2D (WART-22), GPU (WART-24) and the DOM label layer (WART-23).

**Implementation details (round 1)**
- **Visibility** (X16): `guide::fixture`, `empty_chart` and `GuideStyle::test_fixture()` are `pub` + `#[doc(hidden)]`, no feature and not `cfg(test)`; the linker drops them from wasm. The example needs no gating.
- **Mark order** in `empty_chart`: grid → X lines/ticks → Y lines/ticks → X labels + X title → Y labels + Y title → chart title. Within an axis: domain line first, then tick marks in ascending value order, then labels in ascending order, then the axis title.
- **Geometry**: x domain line `(plot.x, plot.y+plot.h)`→`(plot.x+plot.w, plot.y+plot.h)`; y domain line along `plot.x`. X tick marks go down by `tick_length`, Y tick marks go left. X label `at` = `(tick_x, plot.bottom + tick_length + tick_padding)` (center, top); Y label `at` = `(plot.x − tick_length − tick_padding, tick_y)` (end, middle). X title `at` = (plot horizontal centre, vertical centre of `layout.x_title`); Y title `at` = (centre x of `layout.y_title`, plot vertical centre), rotated −90. Coordinates rounded to 0.01 px; a tick is dropped if its rounded position is outside the plot by more than 0.01 px.
- **Tick count**: `tick_count(axis length, min spacing)` for `nice` and `ticks`; Y length = plot.h, and the layout callback uses WART-18's two-pass procedure. Scale ranges are set by `empty_chart` from `layout.plot`.
- **Overlap halving**: `count = max(2, count / 2)` (integer division) passed to `scale.ticks`; stop at 2 even if the set did not change. Gap rule: `(x[i+1] − w[i+1]/2) − (x[i] + w[i]/2) < min_label_gap`, widths from `measure.width(label, tick_label_font)`. The unit test uses x domain `[0, 1e9]` at 200 px and asserts the final count is smaller than the initial count and no adjacent gap is below `min_label_gap` (or the count is 2).
- **Gridline skipping**: only at the left and bottom edges (the axes); top/right gridlines are drawn; tick marks are always drawn.
- **Edges**: `Some("")` titles and a `None` layout rect give no marks; non-finite tick positions are filtered out, never panicking.
- **Visual review**: the PR description links or embeds `tests/snapshots/empty-chart.snap.svg`.

**Round 2 details**
- **Scales in `empty_chart`**: inside each layout tick-label callback, build a scale with range `[0, len]`, `nice(tick_count(len, min_spacing))`, and return its `ticks(...)` labels. After layout, rebuild both scales from the **original** domain with the final plot lengths, `nice` with the final `tick_count`, and call `axis_ticks`. A mismatch with the widths layout measured (e.g. a wider final label) is accepted; there is no extra pass. No `nice` before the callbacks.
- **`GuideStyle::test_fixture()`**: all three strokes `Join::Miter`, `Cap::Butt`, `dash: None`, `snap: true`; colours alpha 255 (`#8c959f` axis/ticks, `#e6e8eb` grid, `#59636e` tick labels, `#1f2328` axis titles and title); family `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`, `italic: false`. Background `#ffffff`.
- **Derives**: `GuideStyle`, `AxisMarks` derive `Debug, Clone, PartialEq`; `GridOptions` also `Copy`.
- **`tick_count`**: non-finite or negative length, or NaN/zero/negative spacing → 2.
- **Fixture bytes**: `dump_scenes` writes `serde_json::to_string_pretty(&scene)` plus one trailing `\n`; f32 values as serde_json prints them.
- **Dependent tests**: if a WART-22/23/24/27 spec hard-codes facts of the old fixture (pixel rows, label count, draw calls, tick length), this PR updates those expectations to the generated scene, keeping each assertion's intent, and lists each change in the PR.
- **CI step**: appended to the existing `rust` job after `cargo test -p wasmchart-render --features testing`.
- **Axis title with no rect**: `Some(title)` with a `None` layout rect gives no mark.
- Tick marks, domain lines and gridlines are `Mark::Line` with `stroke.snap = true`; labels are `Mark::Text` with the style colour. Y ticks ascend (bottom to top); the y range is `[plot.bottom, plot.y]`. Halving changes only the tick set, never the layout.

## API
Internal Rust API. No TS change.

## Acceptance criteria
- [ ] `cargo test -p wasmchart-core` passes with unit tests for: `tick_count`; default grid = y only; `GridOptions { x: true, y: false }` gives vertical lines only; gridline skipped at the axis; overlap halving with long labels at 200 px width; degenerate layout → no marks; y title rotation −90; title anchored at `layout.plot.x`.
- [ ] SVG snapshot `empty-chart` (WART-21 harness, `tests/snapshots/empty-chart.snap.svg`) is committed and passes in `cargo test -p wasmchart-render --features testing` (X16).
- [ ] **Fixture match (A2)**: `cargo run -p wasmchart-core --example dump_scenes` writes the generated scene to `tests/fixtures/empty-axes.scene.json`; this PR adds the step `cargo run -p wasmchart-core --example dump_scenes && git diff --exit-code tests/fixtures` to the `rust` CI job. The fixture is replaced by the generated scene (`dump_scenes` writes only `empty-axes.scene.json`), and every snapshot that renders it is re-accepted in this PR: WART-21's `empty-axes`, `conformance__empty-axes`, and any WART-22/24 snapshot or test reading it; the conformance suite (WART-27) passes on all gating backends.

## Testing
Native `cargo test` with the insta SVG harness from WART-21; conformance suite (WART-27) re-run if the fixture changes.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Snapshot SVG attached to the PR for visual review
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Rust core? → A: Yes. (repo: docs/decisions.md D1)
- Q: Gridline defaults? → A: Horizontal (y) on, vertical (x) off; `x.grid` and `y.grid` override. (repo: docs/decisions.md P5)
- Q: Title alignment? → A: Left-aligned over the plot rect. (repo: docs/decisions.md P3)
- Q: Relationship to the hand-written fixture? → A: The generated empty-chart scene must match `tests/fixtures/empty-axes.scene.json`, or replace it in the same PR. (repo: docs/decisions.md A2)
- Q: Where do label positions go? → A: Text marks in the scene; raster backends place them via the DOM label layer. (repo: docs/architecture-plan.html, "Text")
- Q: Tick density rule? → A: `max(2, floor(len / min_spacing))`, min spacing from theme tokens (WART-20). (author)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: If sizes disagree with the theme tokens? → A: WART-20's tokens win. (repo: docs/decisions.md X8)
- Q: Default chart for the generated scene? → A: 640×400, light theme, FixedMetrics. (repo: docs/decisions.md X11)
- Q: How do gridlines learn the final tick set (B1)? → A: New `pub fn axis_ticks(...) -> Vec<Tick>`; `grid_marks` takes the tick slices. (author)
- Q: Where does the snapshot test live, and visibility of fixture helpers (B2, B3)? → A: `crates/wasmchart-render/tests/`, run with `--features testing`; helpers `pub` + `#[doc(hidden)]`. (repo: docs/decisions.md X16)
- Q: Fixture reconciliation and CI step (B6)? → A: Replace the fixture, re-accept every snapshot that renders it, add the dump + `git diff --exit-code tests/fixtures` step to the rust CI job. (author)
- Q: Mark order, geometry, signatures, tick count, halving, gridline skipping, edges, PR attachment (B4, B5, C1–C8)? → A: As in *Implementation details (round 1)* and the API block. (repo: docs/decisions.md X14, junior default)
- Q: How `empty_chart` combines nice, the layout callback and the final scales (round 2 B1)? → A: Nice inside the callback; final scales rebuilt from the original domain and niced at the final length; mismatches accepted. (repo: docs/decisions.md X14, junior default)
- Q: Stroke fields, font/alpha, derives, `tick_count` edges, fixture bytes, dependent tests, CI placement, titles without rects (round 2 C1–C8)? → A: As in *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: Changeset? → A: One `minor` changeset naming both packages. (repo: docs/decisions.md X12)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- WART-34 adds a last parameter `tick_suffix: Option<&str>` to `axis_ticks`, appended to every `Tick.label` before the overlap halving (histogram percent ticks, P19). Implemented in WART-34's PR; existing callers pass `None`.
- WART-27 is a dependency because the fixture-match criterion runs the conformance suite (A2).
- This PR also changes WART-22, 23, 24 and 27's specs, where they hard-code facts of the old `empty-axes` fixture (expectations updated to the generated scene, intent kept, each listed in the PR).

## Grooming log

### Round 1
- B1 tick sharing → `axis_ticks` + tick slices (author)
- B2/B3 → X16 (repo)
- B4, B5 → junior guesses (junior default)
- B6 → replace fixture, re-accept snapshots, CI step (author)
- C1–C8 → junior guesses (junior default)

### Round 2
- B1 scale/callback order → junior guess (junior default)
- C1–C8 → junior guesses (junior default)
- Global: changeset (X12); acceptance command plain `cargo test -p wasmchart-core`
- Coordinator: cross-ticket effect recorded in Notes

### Round 3: READY
