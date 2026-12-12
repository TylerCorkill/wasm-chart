---
id: WART-15
title: Add band scale
status: ready
groomed: 2026-12-11, 2 rounds
tracker: https://linear.app/theboiler/issue/WART-15
depends-on: [WART-3, WART-10, WART-13]
---

## Why
Categorical axes (bar charts, wave 1 after the MVP) need a band scale that splits a pixel range into equal bands with padding. The plan puts it in the shared M1 pipeline so later charts need no scale work. Solved when band positions and widths match d3's `scaleBand` for padding, alignment and rounding cases, and tick centres match the committed fixture.

## Scope
**In scope**
- `crates/wasmchart-core/src/scale/band.rs`.
- Fixtures from d3-scale `scaleBand` via `scripts/gen-scale-fixtures.mjs` (extend WART-13's script; d3 devDependencies from the root `package.json`, WART-3) → `crates/wasmchart-core/tests/fixtures/scale/band.json`.

**Out of scope**
- Any chart that uses it (bar chart is post-MVP). No spec field selects a band scale in the MVP (`ScaleKind` stays linear/log/time).
- Point scale, ordinal colour scales.

## Behaviour
```rust
pub struct BandScale { .. }
impl BandScale {
    pub fn new(domain: Vec<String>, range: [f64; 2]) -> BandScale;
    pub fn padding_inner(self, p: f64) -> Self; // clamped to [0, 1]; default 0
    pub fn padding_outer(self, p: f64) -> Self; // clamped to >= 0; default 0
    pub fn padding(self, p: f64) -> Self;       // sets both
    pub fn align(self, a: f64) -> Self;         // clamped to [0, 1]; default 0.5
    pub fn round(self, r: bool) -> Self;        // default false
    pub fn map(&self, key: &str) -> Option<f64>; // band start in px; None for unknown keys
    pub fn bandwidth(&self) -> f64;
    pub fn step(&self) -> f64;
    pub fn ticks(&self) -> Vec<Tick>;           // one per domain entry, value = band centre px, label = key
}
```
- Semantics identical to d3 `scaleBand` (step, bandwidth, align, round, reversed range).
- Duplicate domain keys keep the first occurrence (d3 behaviour).
- Empty domain: `step` and `bandwidth` exactly as d3's formula gives them (no special case); `ticks()` empty, `map` returns None.
- Zero-width range: all bands at the start, bandwidth 0.
- Units: range in CSS px.

**Implementation details (round 1)**
- Tick value = `map(key) + bandwidth() / 2`, no extra rounding (half-pixel centres are possible with `round`).
- Clamps follow this ticket, not d3: inner to [0, 1], outer to ≥ 0, align to [0, 1]; `padding(p)` calls both setters (so `padding(2)` → inner 1, outer 2). Fixtures use only non-negative paddings.
- Step/bandwidth use d3's formula as-is: `step = range / max(1, n − paddingInner + 2·paddingOuter)`, `bandwidth = step·(1 − paddingInner)`.
- No input validation: a NaN range propagates as in d3, no panic. NaN passed to a padding or align setter is ignored (the previous value is kept), stated in rustdoc.
- Fixture cases vary one parameter at a time with the others at defaults, plus a few combined cases (about 20 total); forward range `[0, 500]`, plus `[0, 503.7]` for the round cases.
- Duplicates are removed at construction (first occurrence kept); `ticks()` returns one tick per unique key.
- Add `pub mod band;` and `pub use band::BandScale;` to `scale/mod.rs`; `BandScale` does not implement `ContinuousScale`.

## API
Internal Rust API only. No TS change. No trimming impact (unused by MVP charts; dead code removed by the linker).

## Acceptance criteria
- [ ] `band.json` has ≥ 12 cases: 1, 3, 10 keys; paddingInner 0, 0.1, 0.5, 1; paddingOuter 0, 0.5, 2; align 0, 0.5, 1; round true/false; reversed range `[500, 0]`; empty domain; duplicate keys.
- [ ] Each `band.json` case also has a `ticks` array computed by the generator: value = d3 `scale(key) + bandwidth/2` (no extra rounding), label = key, one per unique key in first-occurrence order.
- [ ] `cargo test -p wasmchart-core scale::band` passes: `map`, `bandwidth`, `step` and `ticks` equal fixtures within 1e-9 absolute.
- [ ] Rust unit tests (not compared with d3) for the clamps: negative and > 1 inner padding, negative outer padding, `padding(2)` → inner 1, outer 2, align outside [0, 1]; and a no-panic test with NaN range and NaN padding/align.

## Testing
Native `cargo test` against committed fixtures.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Rustdoc
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Rust core? → A: Yes. (repo: docs/decisions.md D1)
- Q: Reference semantics? → A: d3-scale `scaleBand`, including defaults (paddings 0, align 0.5, round false). (author)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Tick verification? → A: `ticks` added to `band.json` from the generator; the "ticks match d3" claim is dropped (d3 has no band ticks). (author)
- Q: Rounded tick centres, clamps vs d3, empty-domain formula, NaN input, fixture combinations/tolerance, mod registration, duplicate keys (C2–C7, C9)? → A: As in *Implementation details (round 1)*. (repo: docs/decisions.md X14, junior default)
- Q: Is WART-10 a dependency (C8)? → A: Yes, added (CI is a criterion); WART-2 is covered through WART-13. (repo: docs/decisions.md X14, junior default)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- https://github.com/d3/d3-scale#band-scales

## Grooming log

### Round 1
- C1 ticks → added to band.json; d3 claim dropped (author)
- C2–C7, C9 → junior guesses (junior default)
- C8 → WART-10 added to depends-on (junior default)

### Round 2: READY
