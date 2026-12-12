---
id: WART-31
title: Add legend, series colours and point markers
status: ready
groomed: 2026-12-11, 5 rounds
tracker: https://linear.app/theboiler/issue/WART-31
depends-on: [WART-12, WART-16, WART-17, WART-18, WART-19, WART-20, WART-21, WART-22, WART-23, WART-24, WART-27, WART-28, WART-29, WART-30]
---

## Why
A multi-series line chart is unreadable without distinct colours and a legend, and sparse series need point markers (plan "MVP charts": "One or many series, each with its own colour from the theme", "Optional point markers, legend, gridlines"). Solved when snapshots for 1, 3 and 10 series show the right colours, a legend naming each series when there are 2 or more, and markers when enabled.

## Scope
**In scope**
- `crates/wasmchart-core/src/charts/line_style.rs`: series colour selection and `legend_marks`.
- `LegendItem` fields in `crates/wasmchart-core/src/charts/mod.rs` (WART-28 declares the type empty).
- `impl ChartKind for Line { fn legend(..) }`; per-series colours, marker marks and the new mark order in `charts/line.rs`.
- `crates/wasmchart-core/src/guide/legend.rs`: `legend_marks(legend, layout, theme) -> Vec<Mark>`, and one call in WART-28's `build` (after grid marks, before `K::marks`).
- Snapshot tests, conformance cases, a playground example.

**Out of scope**
- `Mark::Point` and its drawing in renderers: WART-16, WART-21/22/24 (A1).
- Legend box size, position and row wrapping: WART-18 (P4). This ticket supplies the labels and draws inside `layout.legend_items`.
- Theme token values: WART-20 (X8: its tokens win).
- Clicking legend items to hide series: not in the MVP; events are WART-38.
- Histogram legend: none (single series).
- Tooltip swatch: WART-38.
- The spec fields `LineSpec.legend`, `LineSpec.markers`, `SeriesSpec.color`, `SeriesSpec.markers`, their TS types, the colour validation (`series[<i>].color: expected a hex colour like "#0072B2"`) and `SeriesSpec::color() -> Option<Color>`: WART-12 (X2). This ticket adds no spec fields, no parser and no TS regeneration.

## Behaviour
**Colours (P8).** Series *i* colour = `spec.series[i].color()` (WART-12) if `Some`, else `theme.palette[i % theme.palette.len()]` (7 Okabe–Ito colours, cycling; same in dark). The colour is used for the series' path stroke, its markers and isolated dots (WART-30), and its legend swatch.

**Colour syntax and validation.** WART-12's (X2): `#rgb`, `#rrggbb`, `#rrggbbaa`, alpha honoured; invalid values fail validation before `transform`. An alpha colour (e.g. `#7F3FBF80`) is used as is everywhere (path, markers, dots, swatch); overlapping markers darken.

**Legend (P4).**
- `legend()` returns `Some` when `spec.legend` is `Some(true)`, or when `spec.legend` is `None` and there are ≥ 2 series; `None` when `spec.legend` is `Some(false)` or there are no series.
- Items: one per series in input order. `label` = `name` if present (an empty string counts as present), else `id`. No truncation (WART-18 gives a too-wide item its own row). `color` = the series colour. `marker` = whether markers are on for that series.
- WART-18 receives the labels and lays out each item as `legend_swatch` (12) + `legend_swatch_gap` (4) + label width, items `legend_item_gap` (16) apart, rows `legend_row_gap` (4) apart, above the plot, left-aligned, wrapping (WART-20 tokens, X8).
- `legend_marks` zips `legend.items` with `layout.legend_items` (so an empty layout, e.g. a degenerate size, emits no legend marks and never panics). The swatch is a horizontal line of length `sw` (the layout rect's width only reserves space; no filled square). Label font tokens are the same ones WART-20 uses to fill WART-18's `legend_font`, so measured and drawn text agree by construction (no extra test; WART-18 untouched). Per item, with `r` the layout rect (WART-18: `y` = row top, `h = max(legend_font.size, legend_swatch)`), `sw = theme.legend_swatch`, `gap = theme.legend_swatch_gap` and `cy = r.y + max(theme.legend_size, sw) / 2`:
  - Swatch: `Mark::Line { a: (r.x, cy), b: (r.x + sw, cy), stroke: Stroke { color, width: theme.series_width, dash: None, join: Miter, cap: Butt, snap: false } }`.
  - If `marker`: `Mark::Point { at: (r.x + sw / 2, cy), radius: 3.0, style: PointStyle { fill: color, stroke: None }, hit: None }`.
  - Label: `Mark::Text { at: (r.x + sw + gap, cy), text: label, font: Font { family: theme.font_family, size: theme.legend_size, weight: theme.legend_weight, italic: false }, anchor: Anchor { h: Start, v: Middle }, color: theme.text, rotate_deg: 0, role: Legend }`.
  - Legend marks carry no hit. They go right after the grid marks, before the chart marks.
- Labels are drawn by the DOM label layer (WART-23) in canvas/gpu and as `<text>` in SVG.

**Markers (P14).**
- `markers` on the spec (default `false`); `series[i].markers` overrides it for that series.
- Mark order inside `Line::marks`: pass 1, every series' paths in series order; pass 2, per series in order: if markers are on, one `Mark::Point { radius: 3.0, style: PointStyle { fill: colour, stroke: None }, hit: Some(HitRef { series, index }) }` per non-missing point, isolated points included (drawing-order index, X10), so every point gets exactly one `Point`; if off, only the isolated-point dots from WART-30. An isolated point never gets two dots. This moves WART-30's dots to pass 2; update WART-30's snapshots in this PR.
- Missing points (WART-29) get no marker. 1M points with markers on must render (not timed).

**Edge cases.** `legend: true` with zero series → no legend. Duplicate ids are rejected by WART-12. Resize and `setData` need nothing new: the legend is rebuilt on every layout pass.

**Test data (X11).** 640×400, light theme, `FixedMetrics`, `TZ=UTC`, generator seeded 42. `n` series ids `s1`…`sn`, names `Series 1`…`Series n`, 20 points each, x = 0..19, y = `walk(20)` per series in order (WART-30's `walk`).

Renderers: Canvas2D, WebGPU, WebGL2, SVG (none changed).

**Stated assumptions.**
- WART-28 already declares `Legend { items: Vec<LegendItem> }`; this ticket fills in `LegendItem`'s fields only.
- `Theme` has `palette`, `text`, `font_family`, `series_width` and the legend tokens (WART-20); `Mark::Text`, `Mark::Point`, `Mark::Line` are as WART-16 defines them.
- A series with `color` and `markers` overrides uses the same colour for its path, markers, dots and swatch.
- `ChartKind::legend` takes `&Theme` (X3); WART-28's signature is the source of truth if wording differs.
- The changeset is a single file naming both packages.
- The label and swatch `cy` use `theme.legend_size`; WART-18's `r.h` uses `legend_font.size`. They are equal by WART-20, so there is no check.
- WART-30's snapshots changed by the mark reorder are re-accepted in this PR with no separate approval.
- Each series colour is computed once and shared by path, markers, dots and swatch; alpha is not pre-multiplied.
- `legend: true` with exactly 1 series shows one item; 0 series shows no legend.

## API
No TS change: `legend?`, `markers?`, `series[].color?`, `series[].markers?` come from WART-12's generated types. Defaults applied here: `legend` = `series.length >= 2`; `markers` = false.
```rust
pub struct LegendItem { pub label: String, pub color: Color, pub marker: bool }
pub fn legend_marks(legend: &Legend, layout: &Layout, theme: &Theme) -> Vec<Mark>;
```
No warnings are added (WART-31's range W070–W079 stays unused).

## Acceptance criteria
- [ ] `cargo test -p wasmchart-render --features testing --test line_style`: insta SVG snapshots `line-series-1` (no legend), `line-series-3`, `line-series-10` (series 8–10 use `#0072B2`, `#E69F00`, `#009E73` again), each in light and dark (`-dark` suffix). All other snapshots in this ticket (`line-legend-forced`, `line-legend-off`, `line-legend-wrap`, `line-markers`, `line-markers-per-series`, `line-color-override`) are light only.
- [ ] Snapshots `line-legend-forced` (1 series, `legend: true`), `line-legend-off` (3 series, `legend: false`), `line-legend-wrap` (10 series at 320×240; the test also asserts `layout.legend_items` spans ≥ 2 distinct `y` values).
- [ ] Snapshots `line-markers` (3 series, `markers: true`, series `s1` with WART-30's `line-gaps` NaNs), `line-markers-per-series` (spec off, `s2` on), `line-color-override` (`s2` with `color: '#7F3FBF80'`).
- [ ] Unit tests: colour for index *i* = `palette[i % 7]`; the override (via `SeriesSpec::color()`) wins, with alpha kept; `legend_marks` with an empty `layout.legend_items` returns no marks; legend label falls back to `id`, and `name: ''` stays `''`; `legend: true` with no series → `None`.
- [ ] Unit test on `line-markers`' scene: every `Path` mark comes before every `Point` mark; no point has two `Point` marks.
- [ ] Scenes of `line-series-3` and `line-markers` written as `tests/snapshots/scene__<name>.snap.json`; cases `packages/conformance/cases/line/<name>.json` pass on every T1 project within WART-27's default tolerance.
- [ ] WART-23's label-alignment check passes for `line-series-3` (legend labels within 1 px of the SVG positions).

## Testing
Native insta snapshots in `crates/wasmchart-render/tests/line_style.rs` (feature `testing`, WART-21 harness, files under `tests/snapshots/`, X16; generator via `#[path]` as in WART-30). Conformance through WART-27 (scene cases, as WART-30 defines) and the T1 Playwright projects. Vitest only if TS code changes.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Playground example "3 series with markers" added to the existing line example page: X11 generator data (3 series, `walk(20)`), `markers: true`; no test beyond the playground build
- [ ] One changeset for `@wasmchart/canvas` and `@wasmchart/gpu`, bump `minor` (X12): a randomly named `.changeset/*.md` with the summary "Add legend, per-series colours and point markers to line charts"
- [ ] PR opened from the Linear branch (`gitBranchName`), titled per C2, squash-merged once all required checks are green (D16)

## Decisions
- Q: Which snapshots get dark variants? → A: Only `line-series-1`, `line-series-3`, `line-series-10`; the rest are light only (junior default)
- Q: Where does the playground example go, and is it tested? → A: The existing line example page, X11 data with `markers: true`; no test beyond the playground build (junior default)
- Q: Changeset file and text? → A: Randomly named `.changeset/*.md`, summary "Add legend, per-series colours and point markers to line charts" (junior default)
- Q: `legend_font` vs the drawing tokens? → A: Same by construction (WART-20 fills `legend_font` from the tokens); no test, WART-18 untouched (junior default)
- Q: Swatch shape? → A: A horizontal line of length `legend_swatch`, as written (junior default)
- Q: Markers-on and isolated points? → A: Every non-missing point gets exactly one `Point` with its drawing-order `HitRef` (junior default)
- Q: Which packages? → A: Both, identical API (repo: docs/decisions.md D2)
- Q: Palette, cycling, override? → A: Okabe–Ito without black (7), same in dark, cycling; `series[i].color` overrides (repo: docs/decisions.md P8)
- Q: Legend swatch sizes: 16/8 or the theme's 12/4/16/4? → A: Theme tokens win: swatch 12, swatch gap 4, item gap 16, row gap 4 (repo: docs/decisions.md X8)
- Q: When is the legend shown, and where? → A: 2+ series, `legend: boolean` overrides; above the plot, left-aligned, wrapping (repo: docs/decisions.md P4)
- Q: Marker field, default, shape and size? → A: `markers?: boolean` on spec and series, off by default, 3 px-radius circles in the series colour (repo: docs/decisions.md P14)
- Q: Which mark draws circles? → A: `Mark::Point`, from WART-16 (repo: docs/decisions.md A1)
- Q: How does `legend` get colours? → A: `ChartKind::legend` receives `&Theme` (repo: docs/decisions.md X3)
- Q: Who defines `LegendItem`'s fields? → A: This ticket: `{ label, color, marker }`; layout still gets labels only (author)
- Q: Who owns the spec fields, colour validation and parsing? → A: WART-12: fields, validation and `SeriesSpec::color()`; this ticket adds none of them (repo: docs/decisions.md X2; coordinator override)
- Q: Literals or theme tokens in the legend recipe? → A: Tokens `legend_size`, `legend_weight`, `font_family`, `legend_swatch`, `legend_swatch_gap`; fixed 3.0 marker radius (repo: docs/decisions.md X8; coordinator override)
- Q: What do `layout.legend_items` rects contain? → A: `y` = row top, `h = max(legend_font.size, legend_swatch)` (repo: docs/tickets/WART-18-layout.md; coordinator override)
- Q: Layout and legend item counts differ? → A: Zip; empty layout → no legend marks (junior default)
- Q: Isolated dots after the reorder, alpha colours, swatch caps? → A: Reorder only, dot unchanged; alpha used as is; swatch butt cap, miter join as written (junior default)
- Q: Warning codes? → A: None needed; range W070–W079 reserved (repo: docs/decisions.md X1)
- Q: Test fixtures? → A: Shared generator, seed 42; 640×400, light, `FixedMetrics` (repo: docs/decisions.md X11)
- Q: Legend drawing recipe? → A: `Mark::Line` swatch with butt caps, optional `Mark::Point` (r 3), `Mark::Text` role Legend, left anchor, vertically centred in the row; no hit; drawn after the grid, before the series (junior default)
- Q: Mark order with markers? → A: All paths first, then per-series markers or isolated dots (junior default)
- Q: Fixture data and sizes? → A: `s1…sn`, `Series n`, 20 points, 640×400; wrap case 320×240 (junior default)
- Q: Point style, label fallback, zero series, resize? → A: Fill only; empty name kept; no legend for zero series; no extra update work (junior default)
- Q: Conformance tolerance and the label check? → A: Default tolerance; WART-23 check on `line-series-3` (junior default)
- Q: Legend dot size? → A: Radius 3, as plot markers (junior default)
- Q: Changeset? → A: Both packages, `minor` (repo: docs/decisions.md X12)
- Q: Dependencies? → A: Every ticket whose deliverable is used (repo: docs/decisions.md T2)
- Q: How are PRs merged? → A: Squash-merge on green from the Linear branch (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Plan: "MVP charts", "GPU rendering" (instance buffers incl. points), "Shared, in the MVP" (theme tokens, light and dark).
- Okabe & Ito, "Color Universal Design".

## Grooming log

### Round 1
- B1 legend geometry → X8 tokens 12/4/16/4 (repo: docs/decisions.md X8; coordinator override)
- B2 theme access in `legend` → `&Theme` argument (coordinator override)
- B3 `Legend`/`LegendItem` fields → filled in by this ticket (coordinator override)
- B4 drawing recipe → as in Behaviour (junior default)
- B5 z-order and isolated points → paths first, then markers or isolated dots (junior default)
- B6 colour error → WART-12's exact string `series[0].color: expected a hex colour like "#0072B2"` (repo: docs/decisions.md X2; coordinator override)
- B7 fixtures → X11 generator (repo: docs/decisions.md X11; coordinator override)
- C1 `PointStyle` → WART-16's `{ fill, stroke }` (repo: docs/tickets/WART-16-scene-marks-hit-index.md)
- C2 labels → `name` else `id`; empty name falls back; no truncation (junior default)
- C3 zero series / duplicates → no legend; duplicates rejected by WART-12 (repo: docs/decisions.md X2)
- C4 resize and `setData` → nothing beyond WART-36 (junior default)
- C5 tolerance → WART-27's default (junior default)
- C6 marker radius → fixed 3 px (junior default)
- C7 playground → line page, 3 series with markers; no docs page (junior default)
- Warning codes: none used; W070–W079 reserved (repo: docs/decisions.md X1)

### Round 2
- B1 spec-field and colour ownership → WART-12 owns fields, validation and `SeriesSpec::color()`; no fields, parser or TS regeneration here (repo: docs/decisions.md X2; coordinator override)
- B2 legend text → `theme.legend_size`, `theme.legend_weight`, `theme.font_family` (coordinator override)
- B3 swatch geometry → `theme.legend_swatch`, `theme.legend_swatch_gap`; fixed 3.0 radius (coordinator override)
- C1 item-count mismatch → zip; no marks with an empty layout (junior default)
- C2 isolated dots → reorder only; radius, fill, hit unchanged (junior default)
- C3 alpha override → same semi-transparent colour everywhere (junior default)
- C4 swatch caps vs plot line → intentional as written (junior default)

### Round 3
- B1 legend item rect geometry → `y` = row top, `h = max(legend_font.size, legend_swatch)`, per WART-18's round-2 fold (repo: docs/tickets/WART-18-layout.md; coordinator override)
- C1 `legend_font` vs drawing tokens → same by construction; no test (junior default)
- C2 swatch shape → line swatch as written (junior default)
- C3 markers on → exactly one `Point` per non-missing point, isolated included (junior default)
- Assumptions stated in the body (Legend declared by WART-28, Theme/Mark fields, override colour use, `legend` signature, changeset) (junior default)

### Round 4
- C1 dark variants → only `line-series-1/3/10`; the rest light only (junior default)
- C2 playground example → existing line page, X11 data, `markers: true`; build only (junior default)
- C3 changeset → random name, summary "Add legend, per-series colours and point markers to line charts" (junior default)
- Round-4 assumptions stated in the body (legend_size = legend_font.size, WART-30 snapshot re-acceptance, shared non-premultiplied colour, 1-series forced legend) (junior default)

### Round 5: READY
