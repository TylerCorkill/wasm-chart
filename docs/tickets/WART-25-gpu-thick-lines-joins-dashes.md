---
id: WART-25
title: "GPU renderer: thick lines with joins and dashes, pixel-snapped axes"
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-25
depends-on: [WART-16, WART-21, WART-22, WART-24, WART-27, WART-56]
---

## Why
After WART-24, GPU lines are butt-ended quads with gaps at corners and no dashes, so thick series lines and dashed gridlines look different from Canvas2D and SVG. This ticket makes GPU strokes match them: joins, caps, dashes, and axes snapped to device pixels. Solved when conformance cases for joins, caps, dashes and hairline axes pass on WebGPU and WebGL2 within the harness tolerance.

## Scope
**In scope**
- `crates/wasmchart-render/src/gpu/stroke.rs` and `shaders/segment.wgsl`, new `shaders/join.wgsl`.
- Conformance cases (scene JSON under `packages/conformance/cases/strokes/`) and their SVG snapshots.

**Out of scope**
- Curves (monotone/step are flattened in the core, WART-30). Point markers (WART-31).
- Exact overlap blending of semi-transparent thick strokes (see Behaviour); cases use opaque strokes.
- Performance budgets (WART-32).

## Behaviour
- **Segments**: `SegmentInstance` gains `dist_start: f32` (cumulative CSS-px length along its path), `cap_start`, `cap_end` flags, dash index. Quad extended by `width/2` at ends for `Cap::Square`; `Cap::Round` adds a disc at each path end.
- **Joins** (one `JoinInstance` per interior vertex: vertex, in/out directions, width, colour, join kind):
  - `Round`: disc of radius `width/2` (SDF in fragment shader, MSAA-smoothed).
  - `Bevel`: triangle between the two outer corners and the vertex.
  - `Miter`: quad to the miter point when `1/sin(θ/2) ≤ MITER_LIMIT (4.0)`, else bevel — same rule as Canvas2D/SVG with `miterLimit = 4`.
  - Collinear segments: no join instance.
- **Dashes**: fragment computes `d = dist_start + t·segment_len + dash.offset`, `phase = d mod sum(pattern)`, and discards fragments in gaps. Patterns of 2 or 4 entries (WART-16 `Dash`). Joins and caps inside a gap are discarded by the same rule at the vertex distance. Dashes restart per Path mark (as in Canvas2D/SVG).
- **Snapping**: Line marks with `snap` are snapped on the CPU with `scene::snap_line` at the frame's DPR (already done in WART-24); verify hairlines are fully opaque with MSAA.
- **Known limitation**: where a semi-transparent thick stroke overlaps itself (joins, self-intersection), GPU blends twice; Canvas2D/SVG blend once. Opaque strokes are exact. Documented in rustdoc.
- Applies to WebGPU and WebGL2 (same shaders, translated by wgpu/naga).

**Implementation details (round 1)**
- **Angles** are interior angles between segments throughout.
- **Draw calls**: joins and caps are separate draws; per run, all segments then all joins and caps. Overlaps between different marks in one run are an accepted, documented limitation; the cases never overlap marks.
- **Dash table on WebGL2**: a uniform array of up to 64 patterns (`vec4` pattern + `vec2` offset and total length); `SegmentInstance`'s dash index points into it. More than 64 distinct patterns in a frame → the draw is split into batches of 64. Offset applied as `(d + offset) mod sum` (Canvas2D `lineDashOffset`). Dash ends are hard (discard).
- **Dash caps**: dashed strokes are butt-capped in the cases; per-dash caps are not implemented (documented).
- **Case contents**: chosen by the implementer: opaque `#0072B2` on white, zigzag of equal-length segments, `dash-offset-3` = `[6, 4]` offset 3, hairlines at fractional CSS coordinates that exercise the snap. Each case is a JSON file under `packages/conformance/cases/strokes/` with an inline scene.
- **Degenerate input**: zero-length segments dropped on the CPU (no join across them); a reversal (interior angle 0°, direction dot ≈ −1) falls back to bevel (draws nothing) except for round joins; collinear (|sin| < 1e-4 with a positive dot) draws no join; closed paths are not supported.
- **Other renderers**: small Canvas2D/SVG bugs found by these cases are fixed in this PR and noted; a large one leaves the case skipped with a follow-up issue (T1).
- **Points** keep a solid outline (dash ignored), as in WART-24.
- **Changeset**: one `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12).

**Round 2 details**
- **`hairline-axes` vs SVG at DPR 2**: coordinates are chosen at x.5 CSS px, where the SVG snap (DPR 1) and the device snap at DPR 2 agree; `hairline.spec.ts` is the real exactness check.
- **Caps**: Round caps are `JoinInstance`s of kind Round at path ends, drawn in the same join-pipeline draw as joins; Square caps extend the segment quad.
- **Other renderers' bugs**: "small" = a fix of ~30 lines or fewer in one file with no snapshot churn outside strokes, fixed here; otherwise skip the case with a follow-up issue filed in Linear team WART, project MVP 0.1, status Backlog.
- **Zigzag**: the implementer chooses one shared polyline for all `zigzag-*` cases, no vertex within `width` of the canvas edge.
- **Dash units**: patterns in CSS px (not scaled by DPR, matching Canvas2D under `scale(dpr)`); a reserved sentinel index (`u32::MAX`) means solid.
- **Round joins**: hard `discard` plus MSAA, as in WART-24.
- **hairline.spec.ts**: renders through `fixture_render_scene` on the X15 page; same `chromium-webgpu` no-adapter skip rule as WART-27.
- `Stroke` fields and `MITER_LIMIT = 4.0` from WART-16; dash lengths and `dist_start` in CSS px after `scene::flatten`, accumulated per Path. Cases are inline JSON with `"dpr": [1, 2]`, 160×120, white background, alpha-255 strokes, snapshots `conformance__<name>`.

## API
No public API change. Shader size adds to `gpu.wasm` (size report).

## Acceptance criteria
- [ ] Conformance cases added and passing for both packages (canvas → Canvas2D; gpu → WebGPU in `chromium-webgpu`, WebGL2 in `chromium-webgl2`) at DPR 1 and 2, on 160×120 canvases (so the default 0.5% tolerance is ~100 pixels at DPR 1), within the WART-27 default tolerance (an override only with a written `why` if a case cannot pass otherwise):
  - `zigzag-miter-w1`, `zigzag-round-w2`, `zigzag-miter-w8`, `zigzag-round-w8`, `zigzag-bevel-w8` (a 6-vertex zigzag with interior angles 30°, 60°, 90°, 150° between consecutive segments; 180° = collinear),
  - `sharp-angle-miter-limit` (a spike with a 10° interior angle, width 8 → `1/sin(5°)` ≈ 11.5 > 4, falls back to bevel),
  - `caps-butt-round-square-w10`,
  - `dash-6-4-w2`, `dash-2-2-8-2-w1`, `dash-offset-3`,
  - `hairline-axes` (1 px horizontal and vertical snapped lines).
- [ ] Spec `packages/conformance/tests/hairline.spec.ts` on `hairline-axes` (package `gpu`; DPR 1 and 2; X15 fixture page): a canvas element screenshot decoded with `pngjs`; each line covers exactly `dpr` device rows/columns at the exact stroke colour, excluding the pixels where the lines cross. Runs in all four projects (firefox/webkit non-gating, X13).
- [ ] Module-level rustdoc on `gpu/stroke.rs` states the limitations (semi-transparent overlap, segments-then-joins order within a run, butt-only dash ends, f32 `dist_start` precision on very long paths); `cargo doc -p wasmchart-render --features wgpu` builds without warnings.
- [ ] WART-24's `gpu.spec.ts` draw-call assertion is updated in this PR to "≤ runs × 2 for runs containing Path or Line, ≤ runs otherwise, plus one per extra 64-pattern dash batch" (noted in the PR). Caps and joins share one join-pipeline draw per run.
- [ ] Lines honour dash on every renderer, with the dash phase starting at the snapped `a`; this PR removes WART-24's "dashes drawn solid" fallback for Lines and Paths.

## Testing
Conformance suite from WART-27 (specs under `packages/conformance/tests/`), run in the four root Playwright projects `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit` (T1, root `playwright.config.ts` from WART-10); `firefox` and `webkit` are non-gating until WART-51 (X13). The gpu backend follows the project (`chromium-webgl2` is the forced-WebGL2 lane); no new projects.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Diff images attached to the PR for any case using more than 50% of its mismatch budget
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: GPU library? → A: wgpu; re-groom if the owner drops it after the WART-7 spike. (repo: docs/decisions.md D11)
- Q: How are thick lines drawn? → A: Instanced quads in a shader, 4× MSAA, axes snapped to device pixels. (repo: docs/architecture-plan.html, "Lines")
- Q: Miter limit? → A: 4.0 in every renderer. (author, WART-16)
- Q: Series line width used in cases? → A: 2 px series strokes and 1 px axes/grid are the theme values; cases also cover 1, 3 and 8 px to exercise joins. (repo: docs/decisions.md P7)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Semi-transparent self-overlap? → A: Accepted limitation in the MVP; conformance cases use opaque strokes. (author)
- Q: Where do browser specs live and which projects run them? → A: One root `playwright.config.ts` (WART-10) with exactly four projects; specs under `packages/*/tests/**/*.spec.ts`, `examples/**/tests/**/*.spec.ts` or `tests/browser/**`; no ticket adds projects; specs parametrise over package; the gpu package uses `backend: 'auto'` so the backend follows the project. (repo: docs/decisions.md T1)
- Q: Are Firefox/WebKit failures blocking? → A: Not until WART-51 merges; those jobs run but are non-gating. (repo: docs/decisions.md X13)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Can the cases fail on wrong joins/caps (B1)? → A: 160×120 canvases with the default tolerance. (repo: docs/decisions.md X14, junior default)
- Q: What does "turn" mean (B2)? → A: Interior angles. (author)
- Q: WART-24's draw-call contract (B3)? → A: Joins/caps are extra draws; WART-24's assertion is edited in this PR. (repo: docs/decisions.md X14, junior default)
- Q: Z-order, dash table, dash caps, case contents, degenerate input, fixing other renderers, Points, `dist_start` precision, hairline readback, rustdoc check, changeset (B4, B5, C1–C9)? → A: As in *Implementation details (round 1)* and the acceptance criteria. (repo: docs/decisions.md X14, junior default)
- Q: Hairline at DPR 2 vs the SVG snapshot (round 2 B1)? → A: Coordinates where both snaps agree; the hairline spec is the real check. (repo: docs/decisions.md X14, junior default)
- Q: Dash on Lines (round 2 B2)? → A: Lines honour dash on every renderer, phase from the snapped `a`; WART-24's solid fallback is removed and its text says so. (author)
- Q: Draws per run, reversal vs collinear, small vs large bugs (round 2 B3–B5)? → A: As in the acceptance criteria and *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: Changeset (round 2 C1)? → A: One `minor` changeset naming both packages. (repo: docs/decisions.md X12)
- Q: Missing dependencies (round 2 C2)? → A: WART-22 and WART-56 added. (author)
- Q: Zigzag geometry, dash units/sentinel, round-join AA, "near tolerance", hairline harness (round 2 C3–C7)? → A: As in *Round 2 details*. (repo: docs/decisions.md X14, junior default)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- Theme gridlines are solid and opaque (P7), so the overlap limitation does not affect guides.
- This PR also changes WART-24's `gpu.spec.ts` draw-call assertion (≤ runs × 2 for Path/Line runs, plus one per extra 64-pattern dash batch) and removes WART-24's solid-dash fallback.

## Grooming log

### Round 1
- B1 → 160×120 canvases (junior default)
- B2 → interior angles (author)
- B3 → edit WART-24's assertion in the PR (junior default)
- B4, B5 → junior guesses (junior default)
- C1–C9 → junior guesses (junior default)

### Round 2
- B1, B3–B5 → junior guesses (junior default)
- B2 → Lines honour dash; WART-24 text edited (author)
- C1 → changeset names both packages (X12)
- C2 → WART-22 and WART-56 added (author)
- C3–C7 → junior guesses (junior default)
- Coordinator: cross-ticket effect recorded in Notes

### Round 3: READY
