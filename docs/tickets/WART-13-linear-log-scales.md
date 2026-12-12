---
id: WART-13
title: Add linear and log scales with nice ticks and number formatting
status: ready
groomed: 2026-12-11, 5 rounds
tracker: https://linear.app/theboiler/issue/WART-13
depends-on: [WART-2, WART-3, WART-16]
---

## Why
Stage 5 (Scales): every chart maps data values to pixels and every axis needs readable ticks. The line chart needs linear and log on x and y; the histogram needs linear. Solved when ticks and labels match a well-known reference (d3) for a broad table of domains, so axes look conventional without per-chart work.

## Scope
**In scope**
- `crates/wasmchart-core/src/scale/{mod.rs, linear.rs, log.rs, ticks.rs, format.rs}`.
- Fixture generator `scripts/gen-scale-fixtures.mjs` (uses `d3-scale`, `d3-array` and `d3-format`, pinned as devDependencies of the root workspace; labels = `d3.format(".{p}~f")` with grouping commas inserted when |value| ≥ 10,000; exponent-notation cases hand-written) writing `crates/wasmchart-core/tests/fixtures/scale/{linear,log}.json`, committed.

**Out of scope**
- Time scale and date formatting (WART-14). Band scale (WART-15).
- Choosing the tick count for an axis from its pixel length and avoiding label overlap (WART-19).
- Computing a chart's domain from data (each chart's `domains()`, WART-29/WART-34).
- Locale-aware formatting or a locale option (P1: fixed `en-US`).

## Behaviour
```rust
pub struct Tick { pub value: f64, pub label: String }
pub trait ContinuousScale {
    fn domain(&self) -> [f64; 2];
    fn range(&self) -> [f64; 2];            // pixels, CSS px; may be reversed (y axis: [h, 0])
    fn map(&self, v: f64) -> f64;           // NaN in → NaN out; outside domain extrapolates (no clamp)
    fn invert(&self, px: f64) -> f64;
    fn ticks(&self, count: usize) -> Vec<Tick>; // values inside the domain, ascending
    fn nice(&self, count: usize) -> Self where Self: Sized; // extends domain to tick boundaries
}
pub struct LinearScale { .. }  // LinearScale::new(domain, range) -> Result<Self, ScaleError>
pub struct LogScale { .. }     // base 10 only
pub enum ScaleError { NonFiniteDomain, NonPositiveLogDomain }
```
- **Algorithm**: port d3's `tickIncrement`/`ticks` (steps 1, 2, 5 × 10^k) and `nice` exactly, so fixtures from d3 are the reference. Log ticks and `nice` port d3-scale's `scaleLog` (base 10): powers of 10, plus 2–9 multiples when the domain spans fewer than `count` decades, filtered as d3 does.
- **Domains**: reversed domains (`[10, 0]`) work. Degenerate domain `[v, v]`: `map` returns the range midpoint; `nice` expands to `[v-1, v+1]` if `v == 0`, else to the nice interval around `[v - |v|/10, v + |v|/10]` (author choice; d3 leaves it degenerate). Non-finite bound → `NonFiniteDomain`. Log with any bound ≤ 0 → `NonPositiveLogDomain` (charts decide how to drop non-positive data).
- **Huge/tiny**: domains from 1e-12 to 1e15 wide must produce ≤ `count`×2 ticks and never loop; `count == 0` returns no ticks.
- **Number formatting** (`format.rs`): `fn format_ticks(values: &[f64], step: f64) -> Vec<String>` used by `ticks()`:
  - English (`en-US`) formatting, fixed in Rust (no `Intl`, no locale option).
  - Precision = `max(0, -floor(log10(step)))` decimals (d3 `precisionFixed`), then **trailing zeros trimmed per label** (`0.5`, `1`, `1.5`; d3 `~f`).
  - Thousands separators (`,`) only when |value| ≥ 10,000: `9500` → `9500`, `12500` → `12,500`, `1000000` → `1,000,000`.
  - No SI suffixes.
  - Minus sign is the typographic `−` (U+2212): `−12.5`. `-0` prints as `0`.
  - Exponent notation (`1e−7`, `2.5e21`, with U+2212 in negative exponents) when |value| ≥ 1e21 or step < 1e-6 (author: plain decimals stop being readable there).
  - Log tick labels: port d3's rule exactly: `k = max(1, base·count / ticks.len())`; a tick whose leading digit `i` satisfies `i <= k` is labelled, the others get an empty label `""` (they stay in the Vec). Labelled log ticks use the same number format: `p` = decimals needed to show the smallest labelled tick (0.01 → `p = 2`), `~f` trimming, commas from 10,000, exponent notation only under the exponent rule. The fixture generator computes log labels the same way itself (it does not use d3's default `.0e` log format).

Units: domain in data units, range in CSS pixels. Renderers: not applicable.

**Edge cases (round 1)**
- Log `map(v ≤ 0)` → NaN. `ticks()` on a degenerate domain `[v, v]` → `[v]` (with its label). `ticks(0)` or a non-finite domain → `vec![]`, no panic. `ticks(1)` follows d3.
- The degenerate-domain `nice` rule (±|v|/10, or [−1, 1] for 0) applies to log as well. Log `nice` ignores `count` (as d3). `nice` keeps the domain's orientation (reversed stays reversed); `ticks()` is always ascending.
- ±Infinity inputs to `map`/`invert` propagate through the maths with no special-casing. A non-finite range is accepted; `map` returns whatever the maths gives. `invert` on a degenerate domain returns `v`.
- Tick bound: plain d3 everywhere, no extra sub-sampling. d3 already gives ≤ `count × 2` ticks for linear domains and for log domains spanning ≥ `count` decades (it ticks over the exponents); log domains narrower than `count` decades may exceed the bound (d3's 1–9 multiples) and d3 wins there.
- Exponent notation: the trigger is per tick set (step < 1e-6) or per value (|value| ≥ 1e21). The mantissa uses the minimum digits needed for the set's step, with trailing zeros trimmed per label. `0` prints as `0`. The exponent has no padding and no `+` (`2.5e21`, `1e−7`).
- "Inside the domain" uses inclusive bounds with exact d3 arithmetic and no tolerance.
- Formatting uses Rust's native formatting; ticks are multiples of the step, so half-way ties do not occur.
- `ScaleError` and both scales derive `Debug, Clone, PartialEq`.

**Fixtures (round 1)**: each case is `{ "domain": [a, b], "range": [r0, r1], "count": n, "values": [...], "labels": [...], "nice": [a', b'] }`. Every listed domain runs at counts 2, 5 and 10 where that makes sense. Range `[0, 500]` for every case, plus `[400, 0]` for the reversed-domain cases. The degenerate-domain cases and the exponent-notation cases (`[1e-12, 2e-12]`) are hard-coded as literal JSON in the generator; everything else comes from d3. The generator is not run in CI (no drift check); d3 packages pinned per C4.

**Round 2 details**
- **Log label step**: labels come from `format_ticks(labelled_values, step = smallest labelled tick)`. If that step < 1e-6, every labelled tick uses exponent form with linear's mantissa rule (so 1 prints `1e0`; e.g. `[1e-7, 1]` labels `1e−7, 1e−6, …, 1e0`). Otherwise the per-value ≥ 1e21 rule applies (log `[1, 1e30]` labels `1, 10, …, 100,000,000,000,000,000,000` up to 1e20, then `1e21` … `1e30`).
- **Degenerate log `nice`**: apply ±|v|/10, then d3 log nice (floor/ceil of the base-10 exponent): `[100, 100]` → `[10, 1000]`, `[5, 5]` → `[1, 10]`. `ticks()` on `[v, v]` → `[v]`. The `v == 0` branch is unreachable for log (`new` rejects 0).
- **Reversed domains in fixtures**: the generator sorts d3's ticks ascending (labels follow their values); `nice` stays reversed. The log label `k` uses the same tick set as `ticks.len()`.
- **Arithmetic**: d3's arithmetic is ported literally (including `i / -inc` for small steps); integer powers of ten use `10f64.powi`.
- `pub mod scale;` in `lib.rs`; nothing exposed through wasm-bindgen or TS. d3 packages pinned exactly (C4), versions recorded in the PR.
- `ScaleError` check order: `NonFiniteDomain` first (a NaN bound gives it even for log), then `NonPositiveLogDomain`. The log round-trip uses the same ±10% sweep and 1e-9 px tolerance. Fixture JSON holds only finite numbers; `labels` has the same length as `values`, unlabelled log ticks are `""`.

**Round 3 details**
- **Log linear fallback**: d3's fallback is ported (when the 1–9 multiples give `z.len() * 2 < count`, ticks come from linear `ticks(u, v, count)`). When it triggers, labels use the linear rule with the fallback's real step, and every fallback tick is labelled (no `i <= k` filter). E.g. `[1, 1.5]` at count 5 → `1, 1.1, 1.2, 1.3, 1.4, 1.5`. If no tick is labelled in the normal log path, all labels are `""`.
- **Degenerate label**: `ticks()` on `[v, v]` labels `v` with the shortest decimal representation (no trailing zeros), with the usual comma and exponent rules per value: `[5, 5]` → `"5"`, `[0.123, 0.123]` → `"0.123"`.
- **Log fixture counts**: 5 and 10 only; the reversed log case is `[100, 1]`.
- **`nice` tolerance**: same as values (`|a−b| ≤ 1e-12·max(|a|,|b|)`, exact when either is 0).
- **Generator labels**: step from `d3.tickStep(start, stop, count)`, `p` from `d3.precisionFixed(step)`, matching Rust's `max(0, −floor(log10(step)))`.
- A degenerate log `map` returns the range midpoint, as linear; `map(v ≤ 0)` returns NaN otherwise. Exponent-form mantissa digits come from the step's decimal exponent relative to the value's (step 2e-13, value 1.2e-12 → `1.2e−12`, U+2212). `serde_json` comes from WART-16 (X17, runtime dependency); this ticket does not add or pin it. Root devDependencies pinned exactly (C4).

**Round 4 details**
- **Negative zero**: the generator maps any label that is `−0` (or trims to it, e.g. `−0.00`) or rounds to zero to `0`.
- **Counts**: every non-degenerate linear domain runs at counts 2, 5 and 10; hand-written cases (`[0,0]`, `[5,5]`, `[1e-12, 2e-12]`) at all three where computable by hand, else one.
- **Test layout**: format and edge unit tests in-module; fixture, bound and round-trip tests in `crates/wasmchart-core/tests/scale.rs`, reading fixtures via `CARGO_MANIFEST_DIR`. `scale/mod.rs` re-exports `Tick`, `ContinuousScale`, `LinearScale`, `LogScale`, `ScaleError`.
- **Log label rule**: d3's full computation, including the `i * base < base − 0.5 → i *= base` adjustment.
- `LinearScale::new` and `LogScale::new` both take `([f64; 2], [f64; 2])`; reversed or equal ranges are accepted. Degenerate linear `nice` widens, then runs d3's nice loop with the given `count`. The generator is ESM (`.mjs`), d3 packages added with `pnpm add -wD --save-exact`, regeneration documented in its header. `ScaleError` needs no `Display`/`Error`. CI needs no Node for this test.

## API
Internal Rust API in `wasmchart-core`. No TS change, no trimming impact.

## Acceptance criteria
- [ ] `linear.json` holds ≥ 20 cases covering: `[0,1]`, `[0,100]`, `[-1,1]`, `[0.001,0.002]`, `[1e6,1e7]`, `[-37.2, 912.4]`, reversed `[10,0]`, `[0,0]`, `[5,5]`, `[1e-12, 2e-12]`, `[0, 1e15]`, counts 2, 5, 10; each with expected `values`, `labels`, and `nice` domain.
- [ ] `log.json` holds ≥ 10 cases: `[1,10]`, `[1,1e6]`, `[0.01, 100]`, `[3, 70]`, `[1, 1.5]`, `[1e-5, 1]`, reversed, counts 5 and 10.
- [ ] `cargo test -p wasmchart-core` passes: values equal fixtures within `|a−b| ≤ 1e-12·max(|a|,|b|)` (exact equality when either is 0), labels equal exactly (degenerate-domain cases use the author rule above, not d3).
- [ ] Format unit tests: `9500`→`9500`, `10000`→`10,000`, `-12500`→`−12,500`, `0.50` at step 0.1 → `0.5`, `1.0` at step 0.5 → `1`, `-0`→`0`, `1e-7` at step 1e-7 → `1e−7`.
- [ ] Bound test: linear `[1e-12, 1e15]` and log `[1e-300, 1e300]` at counts 1, 5 and 10 each return ≤ `count × 2` ticks, without looping.
- [ ] Edge tests: log `nice` on `[100, 100]` → `[10, 1000]` and on `[5, 5]` → `[1, 10]`.
- [ ] `map(invert(px)) == px` within 1e-9 for 1,000 evenly spaced pixel values spanning the range ±10% (deterministic, no RNG) per non-degenerate fixture domain (degenerate domains are skipped).
- [ ] `LogScale::new([0, 10], ..)` and `LinearScale::new([NaN, 1], ..)` return the stated errors.

## Testing
Native `cargo test`. Fixture regeneration: `node scripts/gen-scale-fixtures.mjs` (documented in the script header); fixtures are committed so CI needs no Node for this test.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Rustdoc on the trait and both scales
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Rust core? → A: Yes. (repo: docs/decisions.md D1)
- Q: Which tick algorithm? → A: d3's 1-2-5 algorithm ported exactly, so d3 is the reference. (author)
- Q: Log base? → A: 10 only in the MVP. (author)
- Q: Number label format? → A: `en-US` fixed in Rust; thousands separators from 10,000 up; no SI suffixes; trailing zeros trimmed; typographic minus U+2212. (repo: docs/decisions.md P1)
- Q: Exponent notation? → A: Only for |value| ≥ 1e21 or step < 1e-6. (author)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Test data randomness? → A: None needed here; deterministic sweeps. Shared generator (X11) not used. (author)
- Q: Log label rule? → A: Port d3's `i <= k` rule exactly; the "1, 2 and 5" wording is dropped. (author)
- Q: Log label format (B1)? → A: Same number format as linear, with `p` from the smallest labelled tick; the generator computes labels the same way. (author, junior default)
- Q: Round-trip on degenerate domains and ranges (B3)? → A: Degenerate domains skipped; range `[0, 500]`, plus `[400, 0]` for reversed cases. (author, junior default)
- Q: d3 port vs the ≤ count×2 bound (B6)? → A: Superseded by round 2: plain d3, no sub-sampling. (author)
- Q: Edge cases, exponent format, fixture schema, tolerance, derives, rounding, inclusive bounds (B4, B5, C1–C6)? → A: As in *Edge cases (round 1)* and *Fixtures (round 1)*. (repo: docs/decisions.md X14, junior default)
- Q: Log tick bound (round 2 B1)? → A: Plain d3 everywhere, no sub-sampling; a bound test on wide domains; narrow log domains may exceed it. This supersedes the round-1 sub-sampling wording. (author, confirmed)
- Q: Log labels with the exponent rule, degenerate log `nice`, reversed fixtures, arithmetic (round 2 B2, B3, C1, C2)? → A: As in *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: Changeset (round 2 C3)? → A: One `minor` changeset naming both packages. (repo: docs/decisions.md X12)
- Q: Labels when log falls back to linear (round 3 B1)? → A: Port the fallback; label with the linear rule using its real step, every fallback tick labelled; nothing labelled → all `""`. (author)
- Q: Degenerate-domain label (round 3 B2)? → A: Shortest decimal of `v`. (author, junior default)
- Q: Log counts, `nice` tolerance, generator step/precision (round 3 C1, C2, C4)? → A: As in *Round 3 details*. (junior default)
- Q: Stale B6 row (round 3 C3)? → A: Marked superseded by round 2 (plain d3). (author)
- Q: Who adds `serde_json` (round 4 B1)? → A: WART-16 (X17); WART-16 added to depends-on; this ticket does not add or pin it. (author)
- Q: Negative-zero labels (round 4 C1)? → A: The generator normalises them to `0`. (author)
- Q: Counts, test layout and re-exports (round 4 C2, C3)? → A: As in *Round 4 details*. (junior default)
- Q: d3's `i*base < base−0.5` adjustment (round 4 C4)? → A: Ported in full. (author)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- d3-array `ticks`: https://github.com/d3/d3-array#ticks ; d3-scale log: https://github.com/d3/d3-scale#log-scales
- d3-format `~` (trim) type modifier: https://github.com/d3/d3-format#locale_format

## Grooming log

### Round 1
- B1 log labels → same format, generator mirrors it (junior default)
- B2 log label rule → d3 `i <= k` exactly (author)
- B3 round-trip/ranges → skip degenerate; ranges as guessed (author/junior default)
- B4, B5 edges and exponent format → junior guesses (junior default)
- B6 bound vs d3 → d3 wins for fixtures; subsample wider (author)
- C1–C6 → junior guesses (junior default)

### Round 2
- B1 bound → plain d3, bound test added (junior default)
- B2 log exponent labels → junior guess (junior default)
- B3 degenerate log nice → junior guess (junior default)
- C1, C2 → junior guesses (junior default)
- C3 / global → changeset added (X12); acceptance command plain `cargo test -p wasmchart-core`
- Coordinator confirmed: plain d3 everywhere; the round-1 sub-sampling rule is superseded; the bound test checks ≤ count×2 only for the named wide domains (author)

### Round 3
- B1 log fallback → ported, linear labels with real step (author)
- B2 degenerate label → shortest decimal (author)
- C1, C2, C4 → junior guesses (junior default)
- C3 → B6 row marked superseded (author)

### Round 4
- B1 → WART-16 added to depends-on; no serde_json here (author)
- C1 → −0 normalised (author)
- C2, C3 → junior guesses (junior default)
- C4 → full d3 rule (author)

### Round 5: READY
