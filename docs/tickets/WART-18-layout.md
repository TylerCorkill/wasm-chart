---
id: WART-18
title: "Compute layout: plot rect, axis, title and legend boxes"
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-18
depends-on: [WART-13, WART-16, WART-17]
---

## Why
Stage 6 (Layout): given the chart size, title, axis titles, tick labels and legend entries, decide where the plot area and every guide go, so labels never clip or overlap the plot. It is shared by every chart and re-run alone on resize. Solved when computed rects for six representative size/label combinations are stable snapshot-tested values.

## Scope
**In scope**
- `crates/wasmchart-core/src/layout/{mod.rs, style.rs, legend.rs}`: `compute_layout`, `LayoutInput`, `LayoutStyle`, `Layout`, legend row wrapping.

**Out of scope**
- Marks for axes, grid and title (WART-19); legend marks and the decision whether a legend is shown (WART-31, P4: 2+ series or `legend: boolean`).
- Theme values (WART-20 maps tokens into `LayoutStyle`; tests here use a fixture style with the same numbers).
- Choosing tick values (WART-13/14; this ticket calls back to get labels).

## Behaviour
```rust
pub enum AxisId { X, Y }
pub struct LayoutInput<'a> {
    pub size: Size,                       // CSS px
    pub title: Option<&'a str>,
    pub x_title: Option<&'a str>, pub y_title: Option<&'a str>,
    pub legend: Option<&'a [String]>,     // entry labels; None = no legend
}
pub struct LayoutStyle {                  // all CSS px; filled from theme tokens by WART-20
    pub padding: f32, pub title_font: Font, pub title_gap: f32,
    pub tick_font: Font, pub tick_length: f32, pub tick_padding: f32,
    pub axis_title_font: Font, pub axis_title_gap: f32,
    pub legend_font: Font, pub legend_swatch: f32, pub legend_swatch_gap: f32,
    pub legend_item_gap: f32, pub legend_row_gap: f32, pub legend_gap: f32,
}
pub struct Layout {
    pub plot: Rect, pub title: Option<Rect>, pub x_axis: Rect, pub y_axis: Rect,
    pub x_title: Option<Rect>, pub y_title: Option<Rect>,
    pub legend: Option<Rect>, pub legend_items: Vec<Rect>, // one rect per entry (swatch + label)
}
pub fn compute_layout(input: &LayoutInput, style: &LayoutStyle, measure: &dyn TextMeasure,
                      tick_labels: &mut dyn FnMut(AxisId, f32 /* axis length px */) -> Vec<String>) -> Layout;
```
- x axis along the bottom of the plot, y axis on the left.
- Heights of text rows = `font.size` (em box, WART-17).
- **Vertical stack** (top → bottom): padding; title row + `title_gap` (if title); legend rows + `legend_gap` (if legend); plot; x axis (`tick_length + tick_padding + tick_font.size`); x title row + `axis_title_gap` (if any); padding.
- **Horizontal**: padding; y title column (rotated, width `axis_title_font.size`) + `axis_title_gap` (if any); y axis (`tick_length + tick_padding + max y tick label width`); plot; on the right, half the widest x tick label if it would otherwise extend past the plot edge; padding.
- **Title** (P3): left-aligned over the plot rect: `title.x = plot.x`, width = `plot.w`.
- **Legend** (P4): above the plot, left-aligned at `plot.x`, width ≤ `plot.w`. Each item = swatch (`legend_swatch` square) + `legend_swatch_gap` + label width; items separated by `legend_item_gap`; when the next item would pass `plot.x + plot.w`, it starts a new row (`legend_row_gap` between rows). An item wider than the plot gets its own row and is not truncated (it may extend past the plot but is clipped to the chart's padding box by renderers). Legend height = rows × `max(legend_font.size, legend_swatch)` + gaps. Because rows depend on `plot.w`, horizontal layout is computed first.
- **Tick-label circularity**: pass 1 asks for y labels at an estimated plot height (size.h minus fixed rows); pass 2 recomputes with the real plot height; the y-axis width is the max of both passes (never shrinks, so 2 passes always suffice).
- **Degenerate sizes**: if the computed plot width or height is < 1 px (including 0×0, negative or NaN size), return a `Layout` with every rect zero-sized at the origin, `legend_items` empty and the optional rects `None`; never panic. `tick_labels` may then not be called.
- All rect coordinates rounded to 0.01 px for stable snapshots.

**Exact rects (round 1)**
- `x_axis`: x = plot.x, y = plot.y + plot.h, w = plot.w, h = tick_length + tick_padding + tick_font.size.
- `y_axis`: x = plot.x − axis_width, y = plot.y, w = axis_width (tick_length + tick_padding + max y label width), h = plot.h.
- `y_title`: the unrotated column: w = axis_title_font.size, h = plot.h, x = left of the y axis minus `axis_title_gap`.
- `x_title`: x = plot.x, w = plot.w, h = axis_title_font.size, below the x axis plus `axis_title_gap`.
- `title`: x = plot.x, y = padding, w = plot.w, h = title_font.size.
- `legend`: x = plot.x, w = min(widest row, plot.w), h = rows × row height + (rows − 1) × legend_row_gap; row height = max(legend_font.size, legend_swatch). Items are vertically centred in their row; an item wider than the plot keeps its full width in `legend_items[i]`.

**Algorithm order (round 1)** — exactly:
1. Pass-1 Y call at estimated height = size.h − fixed rows (padding, title row + gap, x axis, x title row + gap; no legend rows), clamped to ≥ 0; y-axis width from those labels.
2. Provisional plot.w = size.w − padding×2 − y title column − y-axis width.
3. X call once with length = provisional plot.w. Right margin = max(0, half the widest x label − padding) (the last tick is assumed at the plot's right edge; the padding absorbs the overhang first); subtract it from plot.w.
4. Legend rows from the final plot.w.
5. Real plot.h from the stack including legend rows; pass-2 Y call at that height; y-axis width = max(pass 1, pass 2). If it grew, plot.w shrinks by the difference; the legend is **not** re-wrapped (a slightly stale wrap is accepted).
6. Degenerate check on the final plot rect only.

**Edge inputs (round 1)**: `legend: Some(&[])` counts as `None`; `Some("")` titles count as `None`; an empty label list gives 0 label width. Each of x, y, w, h is rounded independently with `(v * 100.0).round() / 100.0`; the non-overlap tests allow 0.01 tolerance.

**Test helpers and derives** (X16): `LayoutStyle::test_fixture()` is a plain `pub` fn with `#[doc(hidden)]` in `style.rs` (not `cfg(test)`), so WART-19's examples can call it; WART-20 replaces its body. `insta` (feature `yaml`) is a core dev-dependency, added if missing. `Layout` derives `Serialize, Debug, Clone, PartialEq`; `LayoutStyle` derives `Debug, Clone, PartialEq`.

**Snapshot inputs (round 1)**: y labels `0, 20, …, 100`, x labels `0, 2, …, 10` (closures returning fixed Vecs); case 3 y labels `0`, `250,000`, `500,000`, `750,000`, `1,000,000`; title `Chart title`, x title `Time (s)`, y title `Value`; legend `Series 1`…`Series 10`. The call-count test runs on cases 1–4 (≤ 2 for Y, ≤ 1 for X); degenerate cases may call 0 times.

**Round 2 details**
- **Case inputs**: unless a case says otherwise, x labels are `0, 2, …, 10` and y labels `0, 20, …, 100` (case 3: the `250,000` y list); only the titles and legend listed for a case are set (case 4: title + legend; case 5: title only).
- **Pass-1 height**: padding counts twice (top and bottom).
- **`y_title` x**: `y_axis.x − axis_title_gap − w`, so the column's left edge is at `padding`.
- **Legend after y growth**: `legend.w` uses the final plot.w; the case 4 test asserts item containment, which holds because its y labels are fixed.
- **Legend item rects**: height `max(legend_font.size, legend_swatch)`, y = row top (WART-31 draws the swatch and label centred in it).
- **Derives and keys**: `AxisId` derives `Debug, Clone, Copy, PartialEq, Eq`; `LayoutInput` derives `Debug, Clone, Copy`. `Layout` serialises with default snake_case keys (`legend_items`); X17 covers only Scene JSON.
- **Snapshot tests**: in `layout/mod.rs` under `#[cfg(test)] mod tests`, named `case1_plain_640x400`, `case2_titles`, `case3_wide_y_labels`, `case4_legend_wrap`, `case5_degenerate_small`, `case6_zero_size`; insta's default naming.
- **Degenerate sizes**: any non-finite width or height gives the all-zero layout; no upper bound.
- X tick labels are requested once, at the provisional plot.w, never re-requested. Titles are not truncated or wrapped; the title row height is `title_font.size`. With no y title, plot.x = padding + y-axis width; with no labels, the axis width is `tick_length + tick_padding`. WART-13 is not used in code here. WART-34's tick suffix fields are not added here. `insta` (feature `yaml`) is a core dev-dependency pinned exactly (C4).

## API
Internal Rust API. No TS change.

## Acceptance criteria
- [ ] `cargo test -p wasmchart-core` passes with insta YAML snapshots (`assert_yaml_snapshot!`) of the `Layout` for 6 cases, using `FixedMetrics` and `LayoutStyle::test_fixture()` (exactly the light-preset token values in WART-20's table: padding 16, title 14/600, ticks and legend 12/400, axis titles 12/500, title/axis-title/legend gaps 8, tick length and padding 4, legend swatch 12, swatch gap 4, item gap 16, row gap 4, font family from P7; duplicated here because WART-20 comes after this ticket, and WART-20 asserts `Theme::light().layout_style() == LayoutStyle::test_fixture()`):
  1. 640×400, no title, y labels `0..100`, x labels `0..10`
  2. 640×400, title + x and y titles
  3. 300×200, y labels like `1,000,000`, title
  4. 600×300, title + legend with 10 entries that wraps to ≥ 2 rows
  5. 40×30 with title → degenerate (plot < 1 px), all-zero layout
  6. 0×0 → all-zero layout
- [ ] Tests assert, for cases 1–4: the plot rect does not overlap the y-axis, x-axis, title or legend rects; `title.x == plot.x`; `legend.x == plot.x`; every legend item lies within `[plot.x, plot.x + plot.w]` horizontally (case 4).
- [ ] A test asserts `tick_labels` is called at most twice for Y and once for X.

## Testing
Native `cargo test`, insta snapshots in `crates/wasmchart-core/src/layout/snapshots/`. Review changes with `cargo insta review`.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Rustdoc on `compute_layout` with an ASCII diagram of the boxes
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Rust core? → A: Yes. (repo: docs/decisions.md D1)
- Q: Does resize re-run transforms? → A: No; resize re-enters at stage 6. Layout depends on data only through tick labels. (repo: docs/architecture-plan.html, "Pipeline")
- Q: Title alignment? → A: Left-aligned over the plot rect. (repo: docs/decisions.md P3)
- Q: Legend placement? → A: Above the plot, left-aligned, wrapping to more rows when entries don't fit. (repo: docs/decisions.md P4)
- Q: When is a legend shown? → A: 2+ series, or `legend: boolean` overrides; decided by WART-31, which passes `legend: Some/None` here. (repo: docs/decisions.md P4)
- Q: Where do spacing/font values come from? → A: `LayoutStyle`, filled from theme tokens by WART-20; tests use the same numbers in a fixture. (author)
- Q: Axis positions? → A: x at the bottom, y on the left. (author)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: If another ticket's sizes disagree with the theme tokens? → A: WART-20's tokens win and the other ticket is corrected. (repo: docs/decisions.md X8)
- Q: Default chart for tests? → A: 640×400 CSS px, light theme, FixedMetrics, `TZ=UTC` (cases 1–2 use it). (repo: docs/decisions.md X11)
- Q: Exact rects, algorithm order, overhang rule, edge inputs (B1–B3, B5)? → A: As in *Exact rects*, *Algorithm order* and *Edge inputs (round 1)*. (repo: docs/decisions.md X14, junior default)
- Q: Visibility of test helpers (B4)? → A: Plain `pub` + `#[doc(hidden)]`, not `cfg(test)`. (repo: docs/decisions.md X16)
- Q: Snapshot inputs, rounding, insta/derives, which cases run the call-count test (C1–C3, C5)? → A: As in the body. (repo: docs/decisions.md X14, junior default)
- Q: WART-31's 16/8 swatch numbers (C4)? → A: Use this ticket's token numbers; WART-31 is corrected separately (X8); do not edit it. (repo: docs/decisions.md X8)
- Q: Case inputs, double padding, `y_title` x, legend width after growth, item rects, derives/keys, test names, non-finite sizes (round 2 C1–C8)? → A: As in *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: Changeset? → A: One `minor` changeset naming both packages. (repo: docs/decisions.md X12)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- WART-34 adds `x_tick_suffix: Option<&'a str>` and `y_tick_suffix: Option<&'a str>` to `LayoutInput`; `compute_layout` appends the suffix to the labels returned by `tick_labels` before measuring (for histogram percent ticks like `100%`). Implemented in WART-34's PR; existing callers pass `None`.

## Grooming log

### Round 1
- B1–B3, B5 → junior guesses; algorithm order recorded (junior default)
- B4 → X16 pub + doc(hidden) (repo)
- C1–C5 → junior guesses (junior default; C4 also X8)

### Round 2
- C1–C8 → junior guesses (junior default)
- Global: changeset (X12); acceptance command plain `cargo test -p wasmchart-core`

### Round 3: READY
