---
id: WART-20
title: Add theme tokens with light and dark presets
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-20
depends-on: [WART-8, WART-9, WART-16, WART-18, WART-19, WART-21]
---

## Why
Every colour, font, size and spacing in a chart comes from one set of named tokens, so charts look consistent and dark pages get a dark chart. The core decides what every chart looks like (plan), so tokens live in the core and feed layout, guides and series colours. Solved when the light and dark presets exist with the owner's values, every visual constant in layout and guides reads from a token, and both presets render in snapshots.

## Scope
**In scope**
- `crates/wasmchart-core/src/theme/{mod.rs, light.rs, dark.rs}`: `Theme` struct, the two presets, `Theme::by_name`.
- `Theme::layout_style() -> LayoutStyle` (WART-18) and `Theme::guide_style() -> GuideStyle` (WART-19).
- Replace the bodies of `LayoutStyle::test_fixture()` and `GuideStyle::test_fixture()` with `Theme::light().layout_style()` / `.guide_style()`, so the values exist once; `guide::fixture::empty_chart` and `dump_scenes` then use the theme.
- SVG snapshots `theme-light` and `theme-dark` of the empty chart.

**Out of scope**
- The `theme` spec field (added in WART-12) and picking the preset per chart (chart builds, WART-30/34: `theme` omitted → `light`).
- Series colour assignment, cycling and `series[i].color` overrides (WART-31; it reads `palette`).
- Per-token overrides (not in 0.1, P6). Following `prefers-color-scheme` (not done, P6).
- Tooltip styling (WART-38, CSS custom properties). Renderers.

## Behaviour
```rust
pub struct Theme {
    pub background: Color, pub text: Color, pub text_muted: Color,
    pub axis: Color, pub grid: Color,
    pub palette: Vec<Color>,
    pub font_family: String,
    pub title_size: f32, pub title_weight: u16,
    pub axis_title_size: f32, pub axis_title_weight: u16,
    pub tick_label_size: f32, pub tick_label_weight: u16,
    pub legend_size: f32, pub legend_weight: u16,
    pub series_width: f32, pub axis_width: f32, pub grid_width: f32,
    pub unit: f32, pub padding: f32,
    pub title_gap: f32, pub axis_title_gap: f32, pub legend_gap: f32,
    pub tick_length: f32, pub tick_padding: f32, pub min_label_gap: f32,
    pub min_tick_spacing_x: f32, pub min_tick_spacing_y: f32,
    pub legend_swatch: f32, pub legend_swatch_gap: f32, pub legend_item_gap: f32, pub legend_row_gap: f32,
}
impl Theme { pub fn light() -> Theme; pub fn dark() -> Theme; pub fn by_name(name: &str) -> Option<Theme>; } // "light" | "dark"
```
**Token values** (all sizes CSS px; colours sRGB, alpha 255):

| Token | Light | Dark | Source |
|---|---|---|---|
| background | `#ffffff` | `#0d1117` | P7 |
| text | `#1f2328` | `#e6edf3` | P7 |
| text_muted | `#59636e` | `#9198a1` | P7 |
| axis | `#8c959f` | `#6e7681` | P7 |
| grid | `#e6e8eb` | `#262c36` | P7 |
| palette | `#0072B2 #E69F00 #009E73 #D55E00 #56B4E9 #CC79A7 #F0E442` | same | P8 |
| font_family | `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` | same | P7 |
| title size / weight | 14 / 600 | same | P7 |
| axis title size / weight | 12 / 500 | same | P7 ("axis labels") |
| tick label size / weight | 12 / 400 | same | P7 |
| legend size / weight | 12 / 400 | same | P7 |
| series_width / axis_width / grid_width | 2 / 1 / 1 (grid solid, no dash) | same | P7 |
| unit / padding | 8 / 16 | same | P7 |
| title_gap, axis_title_gap, legend_gap | 8 (1 unit) | same | author, from the 8px unit |
| tick_length, tick_padding | 4, 4 (½ unit) | same | author |
| min_label_gap | 8 | same | author |
| min_tick_spacing_x / _y | 80 / 40 | same | author |
| legend_swatch, legend_swatch_gap, legend_item_gap, legend_row_gap | 12, 4, 16, 4 | same | author |

**Token → style mapping** (author): tick labels use `text_muted`; axis titles, title and legend labels use `text`; axis lines and tick marks use `axis` with `axis_width`; gridlines use `grid` with `grid_width`; all guide strokes `Join::Miter`, `Cap::Butt`, `snap: true`.

**Implementation details (round 1)**
- **`empty_chart` signature after this ticket**: `empty_chart(size, x_domain, y_domain, title, x_title, y_title, grid, theme: &Theme, measure) -> Scene`; background from `theme.background`, styles from `theme.layout_style()` / `theme.guide_style()`. WART-19's callers (`dump_scenes`, the `empty-chart` snapshot) are updated to pass `&Theme::light()`; `dump_scenes` stays light only and the fixture is unchanged.
- **Tokens are literals** in `light.rs`/`dark.rs`; `unit` is documentation only. Unit tests assert the literal values.
- **Font mapping**: each `Font` clones `font_family`, takes the matching `*_size`/`*_weight` tokens, `italic: false`.
- **Strokes**: colours `a: 255`, `dash: None`; `axis` and `tick` strokes are identical (axis colour and width).
- **`test_fixture()`** stays `pub` + `#[doc(hidden)]` (X16) as a thin wrapper over `Theme::light()`. The pre-replacement equality test is deleted after the switch; the table-value tests cover it. Missing `PartialEq`/`Debug` derives on WART-16/18/19 types may be added.
- **Rustdoc**: a values-only Markdown table of all tokens for both presets.
- **`by_name`**: exact, case-sensitive `"light"`/`"dark"`. `Theme` derives `Clone, Debug, PartialEq`.
- **Contrast test**: WCAG 2.x relative luminance (sRGB linearisation threshold 0.03928), `text` on `background`, both presets, ≥ 4.5.
- Tokens nothing reads yet (`series_width`, `palette`, `unit`) ship anyway, covered only by the table-value tests.

**Round 2 details**
- **Snapshot tests**: `crates/wasmchart-render/tests/theme.rs`, names `theme-light` and `theme-dark`; the dark background comes from `Theme::dark().background` through `empty_chart`'s `theme` parameter.
- **Unit tests** (table values, `by_name`, contrast, both styles from both presets): `theme::tests` in `theme/mod.rs`.
- `Stroke` from the tokens is `{ color, width, dash: None, join: Miter, cap: Butt, snap: true }`. `Theme::light()`/`dark()` build their `Vec`/`String` fresh on every call (no caching). `unit` is documentation only. The rustdoc table shows values only.
- If the table disagrees with another ticket's snapshot, the table wins (X8) and this PR re-accepts that snapshot.

## API
Internal Rust API; the public spec field `theme?: 'light' | 'dark'` already exists (WART-12). Not breaking. No trimming impact.

## Acceptance criteria
- [ ] Unit tests assert every value in the table for both presets, and `by_name("light"|"dark")` return them, `by_name("blue")` is `None`.
- [ ] Every field of `LayoutStyle` and `GuideStyle` is derived from a `Theme` token; tests build both styles from both presets.
- [ ] Before replacing the test fixtures, a test (run locally, result noted in the PR description, then deleted) asserts `Theme::light().layout_style() == LayoutStyle::test_fixture()` and `Theme::light().guide_style() == GuideStyle::test_fixture()` (they were written from this table); after the replacement, WART-18's layout snapshots and WART-19's `empty-chart` snapshot and `tests/fixtures/empty-axes.scene.json` are unchanged (`cargo test` and `dump_scenes` + `git diff --exit-code`). If a difference appears, the token table wins (X8) and the snapshots/fixture are re-accepted in this PR.
- [ ] `scripts/check-no-style-literals.sh` (added here, run in the `rust` CI job) greps `crates/wasmchart-core/src/{layout,guide}` for `#[0-9a-fA-F]{6}` and `0x[0-9a-fA-F]{2}`, skipping `guide/fixture.rs` and, in every other file, everything from its first `#[cfg(test)]` line to the end of the file; it exits 0 only when there are no matches and fails closed (non-zero) if a directory is missing or grep errors.
- [ ] SVG snapshots `theme-light` and `theme-dark` (empty chart via `guide::fixture::empty_chart` with WART-19's parameters, differing only by theme; WART-21 harness in `crates/wasmchart-render/tests/`, X16) pass in `cargo test -p wasmchart-render --features testing`.
- [ ] `git diff --exit-code crates/wasmchart-core/src/layout/snapshots tests/snapshots tests/fixtures` is clean apart from the two new theme snapshots (existing snapshots unchanged).
- [ ] Contrast test: `text` on `background` has a WCAG contrast ratio ≥ 4.5 in both presets.

## Testing
Native `cargo test` with insta SVG snapshots (WART-21 harness).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] The token table above in the rustdoc of `Theme`
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Does the core decide what charts look like? → A: Yes; tokens live in `wasmchart-core`. (repo: docs/architecture-plan.html, `theme/` folder)
- Q: Default preset and selection? → A: `light` when `theme` is omitted (not `prefers-color-scheme`, for deterministic output); `theme: 'light' | 'dark'`; no per-token overrides in 0.1. (repo: docs/decisions.md P6)
- Q: Token values? → A: Font stack, sizes/weights, both presets' colours, 2/1/1 px strokes with solid grid, 8 px base unit, 16 px outer padding. (repo: docs/decisions.md P7)
- Q: Palette? → A: Okabe–Ito without black, same in dark mode; cycles; `series[i].color` overrides (WART-31). (repo: docs/decisions.md P8)
- Q: Spacing tokens P7 does not name (gaps, tick length, legend metrics, min tick spacing)? → A: Multiples of the 8 px unit as in the table. (author)
- Q: Which colour for tick labels vs titles? → A: Tick labels muted text; titles, axis titles and legend text. (author)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: What if another ticket's sizes disagree with these tokens? → A: The tokens win and the other ticket is corrected. (repo: docs/decisions.md X8)
- Q: WART-8's `Rgba`/`LIGHT_BACKGROUND`? → A: Delete them, switch WART-8's clear to `Theme::light().background`; WART-8 added to depends-on. (repo: docs/decisions.md X14, junior default)
- Q: `empty_chart` signature, literal check, derived tokens (B2–B4)? → A: As in *Implementation details (round 1)* and the acceptance criteria. (repo: docs/decisions.md X14, junior default)
- Q: Snapshot location and test helper visibility? → A: Render-crate tests, `pub` + `#[doc(hidden)]` helpers. (repo: docs/decisions.md X16)
- Q: Font mapping, derives, equality test, strokes, rustdoc, `by_name`, contrast formula, unused tokens (C1–C8)? → A: As in the body. (repo: docs/decisions.md X14, junior default)
- Q: WART-9 also uses `LIGHT_BACKGROUND` (round 2 B1)? → A: Migrate WART-8's and WART-9's clears to `Theme::light().background`, `clear` takes `Color`, then delete; WART-9 added to depends-on. (author, junior default)
- Q: Literal script mechanics, equality-test proof, snapshot/unit test locations (round 2 C1–C4)? → A: As in the acceptance criteria and *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: Changeset? → A: One `minor` changeset naming both packages. (repo: docs/decisions.md X12)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- `Rgba` and `LIGHT_BACKGROUND` are deleted in this PR, after both users are migrated: WART-8's Canvas2D clear and WART-9's GPU `Handle::render` clear use `Theme::light().background` (same value). `canvas2d::clear(ctx, w, h, color)` takes WART-16's `Color`; WART-8's and WART-9's tests are edited to match and keep passing. No other users exist.
- This PR also changes WART-8's and WART-9's code and tests: both clears use `Theme::light().background`, and `canvas2d::clear` takes `Color`.

## Grooming log

### Round 1
- B1 WART-8 types → delete, WART-8 added to depends-on (junior default)
- B2–B4 → junior guesses (junior default)
- C1–C8 → junior guesses (junior default)

### Round 2
- B1 → migrate WART-8 and WART-9 clears; WART-9 added to depends-on (author)
- C1–C4 → junior guesses (junior default)
- Global: changeset (X12)
- Coordinator: cross-ticket effect recorded in Notes

### Round 3: READY
