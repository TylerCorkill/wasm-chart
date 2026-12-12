---
id: WART-21
title: Add SVG renderer and insta snapshot harness
status: ready
groomed: 2026-12-11, 5 rounds
tracker: https://linear.app/theboiler/issue/WART-21
depends-on: [WART-3, WART-10, WART-16, WART-22]
---

## Why
The SVG renderer is the reference every raster backend is compared against (conformance, WART-27), the source of deterministic snapshot tests in plain `cargo test`, and later `toSVG()` export (WART-39). Solved when any Scene renders to a byte-stable SVG string and snapshot tests run in `cargo test`.

## Scope
**In scope**
- `crates/wasmchart-render/src/svg.rs` behind feature `svg`: `render_svg`.
- `crates/wasmchart-render/src/testing.rs` (behind feature `testing = ["svg", "dep:insta"]`, X16; `insta = { version = "=x.y.z", optional = true, features = ["filters"] }` with the exact latest stable version (≥ 1.40) on the day, per C4 (Cargo.lock committed), never enabled by the wasm crate): `assert_svg_snapshot!(name, scene)` macro wrapping insta.
- insta configured so snapshots live in `tests/snapshots/` at the repo root: path built from `concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/snapshots")` with `prepend_module_to_snapshot(false)`; the caller passes the full name (WART-27 passes `conformance__<name>` itself). All SVG snapshot tests live in `crates/wasmchart-render/tests/`.
- CI: this PR adds the step `cargo test -p wasmchart-render --features testing` to the `rust` job of WART-10's workflow, and `*.snap.new` / `*.pending-snap` to `.gitignore`.
- Snapshots `all-marks` and `empty-axes` of WART-16's fixtures `tests/fixtures/all-marks.scene.json` and `tests/fixtures/empty-axes.scene.json`.

**Out of scope**
- `chart.toSVG()` public API (WART-39). Server-side SVG (not in the MVP, D10).
- Embedding fonts in the SVG.
- Canvas2D/GPU renderers (WART-22, WART-24).

## Behaviour
```rust
pub struct SvgOptions { pub text: bool }        // false = omit Text marks (used by conformance)
pub fn render_svg(scene: &Scene, opts: &SvgOptions) -> String;
```
- Output: `<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">`, then a background `<rect width="100%" height="100%" fill=…/>`, then one element per mark in order, then `</svg>`. One element per line, `\n` line endings, no XML declaration.
- Numbers: rounded to 2 decimals, trailing zeros and `.` trimmed, `-0` → `0`.
- Colours: `#rrggbb`, plus `fill-opacity`/`stroke-opacity` = `a/255` rounded to 3 decimals when `a < 255`.
- Rect → `<rect x y width height fill>`. Path → `<path d="M…L…" fill="none" stroke stroke-width stroke-linejoin stroke-linecap stroke-miterlimit="4" [stroke-dasharray stroke-dashoffset]>` using `scene::flatten`. Line → `<line>` after `snap_line(a, b, width, dpr = 1.0)` when `stroke.snap`.
- Point → `<circle cx cy r fill [stroke stroke-width …]>` (A1; never a path). `radius ≤ 0` → omitted.
- Text (when `opts.text`): `<text x y font-family font-size font-weight [font-style="italic"] fill text-anchor="start|middle|end" dominant-baseline="text-before-edge|central|text-after-edge" [transform="rotate(deg x y)"] class="wc-label wc-label--{role}">` with XML-escaped content (`& < > " '`).
- Path with < 2 points and marks with non-finite coordinates are omitted.
- Empty scene → just the root and background.
- Deterministic: same Scene → identical bytes on every platform.

**Snapshot harness**: `assert_svg_snapshot!("empty-chart", &scene)` calls `insta::assert_binary_snapshot!("<name>.svg", bytes)` (the `.svg` extension inside the name), producing `tests/snapshots/<name>.snap` + `<name>.snap.svg` (e.g. `all-marks.snap`, `all-marks.snap.svg`, `empty-axes.snap`, `empty-axes.snap.svg`). In CI (`CI=true`) insta fails on mismatch without writing files. Developers update with `cargo insta review`.

**Byte format (round 1)**
- Path `d`: space-separated, `M10 20L30 40`. Dash arrays `a b` (space-separated); `stroke-dashoffset` emitted only when non-zero.
- Attribute order is exactly as written in the element templates above. Line → `<line x1 y1 x2 y2 stroke stroke-width stroke-linecap [stroke-dasharray stroke-dashoffset] [stroke-opacity]>`: it honours dash and cap; no join (a single segment has none). If `snap` is false the line is emitted unchanged.
- Point stroke `…` = `stroke stroke-width [stroke-opacity]`; dash and join are ignored for Points.
- `transform` is omitted when `rotate_deg == 0`; the angle uses the same number formatter. `fill-opacity` is formatted to 3 decimals with trailing zeros trimmed. A background with alpha < 255 gets `fill-opacity`.
- Opacity attributes appear only when `a < 255` (fill, stroke, text fill). Path colour alpha goes in `stroke-opacity`.
- The file ends with `\n` after `</svg>`. The empty-scene unit test uses 640×400, background `#ffffff`.
- Text: `VAlign::Top`→`text-before-edge`, `Middle`→`central`, `Bottom`→`text-after-edge`; `HAlign` → `start/middle/end`; `font-size` unitless; attribute values XML-escaped (`"` → `&quot;`); no special whitespace handling.
- Omitted: only the listed cases; "non-finite" includes radius, stroke width and rotate. Rects are emitted as stored, no snapping.
- No `C` command (X6): paths are `M`/`L` only.

**Other (round 1)**: if a WART-16 fixture lacks a required case (dash offset, a Join), edit the fixture in this PR and note it. The CI=true failure is demonstrated once in the PR description (no extra script). `SvgOptions` implements `Default` by hand with `text: true`; `render_svg` and `SvgOptions` are re-exported at the crate root and compile for `wasm32-unknown-unknown` (no `std::fs` outside `testing`). The size impact is informational only. `cargo-insta` is not installed in CI. README: one paragraph at `tests/snapshots/README.md`.

**Round 2 details**
- **Test gating**: the `render_svg` unit tests (number formatting, escaping, empty scene) live in `svg.rs` under `#[cfg(test)]` and need only the `svg` feature; every snapshot integration test file in `crates/wasmchart-render/tests/` starts with `#![cfg(feature = "testing")]`. `cargo test --workspace` and `cargo clippy --workspace --all-targets` compile them away; the `--features testing` CI step is where they run.
- **Decode spec**: navigates to `about:blank`, then `page.evaluate` with a base64 `data:image/svg+xml;base64,…` URL per file; asserts `naturalWidth > 0` only; includes every `*.snap.svg` (WART-27's `conformance__*` files too, once they exist).
- **Snapped Line width**: `stroke-width` is the width returned by `snap_line(a, b, width, 1.0)` (`max(1, round(width))` at DPR 1).
- **Text attributes**: `font-family` is the raw `Font.family`, XML-escaped only; `font-weight` the integer; `font-size` the formatted number without `px`. An empty text string still emits an element. Text colour alpha goes in `fill-opacity`.
- **Fixtures**: loaded from `CARGO_MANIFEST_DIR/../../tests/fixtures/*.scene.json` with `Scene::from_json(...).unwrap()`. If `all-marks.scene.json` needs a new case, existing marks are not moved or recoloured; new ones are appended (WART-22/24 sample its first Point).
- Dash arrays are emitted for Path and Line (`stroke-dasharray` omitted when `dash` is `None`). A Rect with a non-finite coordinate is omitted; a snapped Point stroke is not snapped. `cargo-insta` is not used in CI; snapshots are generated locally and committed.

**Round 3 details**
- **Byte layout**: `fill-opacity` immediately after `fill`; `stroke-opacity` last in the attribute list, after any dash attributes (all elements, including Path). Self-closing tags end `/>` with no space before it; no indentation; `<text …>escaped</text>` on one line.
- **Omission**: the `< 2 points` check uses the stored `pts`; any non-finite point omits the whole Path. A Line with a non-finite endpoint, width or dash value is omitted. A finite stroke with `width <= 0` is emitted unchanged.
- Join/Cap map to lowercase SVG keywords (`miter|round|bevel`, `butt|round|square`). Dash values, `width`, `height` and `viewBox` use the same number formatter. `hit` is ignored. Rect fill alpha goes in `fill-opacity`.
- `assert_svg_snapshot!` is `#[macro_export]` and uses `$crate::` paths to insta. The decode spec reads files with Node `fs`, globbing relative to the repo root.

**Round 4 details**
- **Features**: `svg` is in `wasmchart-render`'s `default`; `testing` is not. No edit to the wasm crates. `testing` implies `svg`; the `svg.rs` unit tests run under `--features svg` (so also under plain `cargo test --workspace`).
- **Degenerate inputs**: a Text with a non-finite font size is omitted; one with size `<= 0` is emitted unchanged; a Point stroke with `width <= 0` is emitted unchanged. The root `width`/`height`/`viewBox` use the formatter as-is, no validation.
- **Text position**: `x`/`y` are the formatted `at`; `rotate(deg x y)` uses the same formatted values; no baseline adjustment beyond `dominant-baseline`.
- The Point `<circle>`, `text: false` and escaping unit tests build small Scenes in code inside `svg.rs`. A snapped Line uses the returned points and width; an unsnapped Line is emitted unchanged. `tests/snapshots/README.md` is plain prose. The insta version chosen on the day is recorded in the PR.

## API
Internal Rust API. No TS change. The `svg` feature is compiled into both wasm files (plan: "SVG output, both, for export"); size impact is reported by WART-10's size report.

## Acceptance criteria
- [ ] `cargo test -p wasmchart-render --features testing` runs snapshots `all-marks` (every mark kind incl. Point with and without stroke; each Join and Cap; a dash with offset; alpha < 255; rotated text; text with `<&>`) and `empty-axes`, and both pass.
- [ ] A unit test asserts a Point renders as exactly one `<circle>` element with `r` equal to its radius.
- [ ] Unit tests: number formatting with rule `(x·100).round() / 100` on the f32 value widened to f64 (`3.14159`→`3.14`, `-0.001`→`0`, `12.5`→`12.5`, `100.0`→`100`); XML escaping; `text: false` omits text; empty scene output exactly equals a literal string in the test.
- [ ] Running the test suite twice produces no snapshot diff; CI with `CI=true` fails if a snapshot is changed without updating.
- [ ] A browser spec globs `tests/snapshots/*.snap.svg` at run time in Node, fails if zero files match, and loads each file's content into the page as a `data:image/svg+xml` URL on an `<img>` (no server needed); it asserts it decodes (`img.decode()` resolves, `naturalWidth > 0`).

## Testing
Native `cargo test` with insta. Snapshots committed under `tests/snapshots/`. The decode check is a Playwright spec `packages/conformance/tests/svg-decode.spec.ts` (the `packages/conformance` package exists from WART-3), run in the four root Playwright projects `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit` (T1, root `playwright.config.ts` from WART-10); `firefox` and `webkit` are non-gating until WART-51 (X13); it needs no wasm, so it does not parametrise over package.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] One-paragraph `tests/snapshots/README.md` on reviewing snapshots
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Is SVG in both packages? → A: Yes, for export; same scene. (repo: docs/architecture-plan.html, "Two SDKs")
- Q: Server-side SVG? → A: Not in the MVP. (repo: docs/decisions.md D10)
- Q: Where do snapshots live? → A: `tests/snapshots/` at the repo root. (repo: docs/architecture-plan.html, workspace tree)
- Q: Snapshot tool? → A: insta. (repo: docs/mvp-breakdown.md WART-21, plan "Testing layers")
- Q: How is a Point drawn? → A: As an SVG `<circle>`. (repo: docs/decisions.md A1)
- Q: What scene is snapshotted? → A: WART-16's committed fixtures. (repo: docs/decisions.md A2)
- Q: Browsers for the decode check? → A: Playwright Chromium, Firefox, WebKit. (repo: docs/decisions.md D20)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: CSS class names on text? → A: `wc-label` and `wc-label--{title|axis-title|tick-label|legend|other}`, the same as the DOM label layer (WART-23). (author)
- Q: Where do browser specs live and which projects run them? → A: One root `playwright.config.ts` (WART-10) with exactly four projects; specs under `packages/*/tests/**/*.spec.ts`, `examples/**/tests/**/*.spec.ts` or `tests/browser/**`; no ticket adds projects; specs parametrise over package; the gpu package uses `backend: 'auto'` so the backend follows the project. (repo: docs/decisions.md T1)
- Q: Are Firefox/WebKit failures blocking? → A: Not until WART-51 merges; those jobs run but are non-gating. (repo: docs/decisions.md X13)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: CI step, `testing` feature, snapshot path/naming (B1–B3)? → A: X16 as written into Scope. (repo: docs/decisions.md X16)
- Q: Relationship to the `Renderer` trait? → A: `render_svg` is a function, not a trait impl; depends on WART-22's trait module existing (WART-22 added to depends-on). (repo: docs/decisions.md X18)
- Q: Byte format (B4)? → A: As in *Byte format (round 1)*. (repo: docs/decisions.md X14, junior default)
- Q: How does the decode spec load files (B5)? → A: Read in Node, load as `data:` URLs, fail on zero files. (repo: docs/decisions.md X14, junior default)
- Q: `C` path command (C5)? → A: None; X6 wins. (repo: docs/decisions.md X6)
- Q: CI proof, text mapping, Line attrs, validation, fixture gaps, insta pin, size, `SvgOptions` default (C1–C4, C6–C9)? → A: As in the body. (repo: docs/decisions.md X14, junior default)
- Q: Test gating under plain workspace runs (round 2 B1)? → A: Unit tests in `svg.rs` (`svg` feature); snapshot integration tests `#![cfg(feature = "testing")]`. (repo: docs/decisions.md X14, junior default)
- Q: insta pin (round 2 B2)? → A: Exact `=x.y.z`, latest stable ≥ 1.40 on the day, `optional = true, features = ["filters"]`. (author)
- Q: Decode spec navigation/encoding, snapped width, text attributes, fixture loading, fixture edits (round 2 C1–C6)? → A: As in *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: Changeset? → A: One `minor` changeset naming both packages. (repo: docs/decisions.md X12)
- Q: Opacity attribute positions and whitespace; Path omission rules (round 3 C1, C2)? → A: As in *Round 3 details*. (junior default)
- Q: `svg` default feature, degenerate Text/Scene sizes, Text position, unit-test scenes (round 4 C1–C4)? → A: As in *Round 4 details*. (junior default)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- insta binary snapshots: https://insta.rs/docs/advanced/#binary-snapshots (needs insta ≥ 1.40).
- This PR also changes the reference that WART-22, 24 and 27 compare against: a snapped Line's `stroke-width` is the width `snap_line` returns at DPR 1 (0.5 px → 1).

## Grooming log

### Round 1
- B1–B3 → X16 (repo)
- B4 byte format → junior guess (junior default)
- B5 decode spec → data URLs, fail on zero files (junior default)
- C5 → X6, no `C` (repo)
- C1–C4, C6–C9 → junior guesses (junior default)
- X18: WART-22 added to depends-on

### Round 2
- B1 gating → junior guess (junior default)
- B2 insta pin → exact `=x.y.z` (author)
- C1–C6 → junior guesses (junior default)
- Global: changeset (X12)
- Coordinator: cross-ticket effect recorded in Notes

### Round 3
- C1, C2 → junior guesses (junior default)
- Assumptions made explicit (keywords, formatter, hit, macro export, spec globbing)

### Round 4
- C1–C4 → junior guesses (junior default)

### Round 5: READY
