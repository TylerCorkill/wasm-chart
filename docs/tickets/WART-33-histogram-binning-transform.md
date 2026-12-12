---
id: WART-33
title: Implement the histogram binning transform
status: ready
groomed: 2026-12-11, 5 rounds
tracker: https://linear.app/theboiler/issue/WART-33
depends-on: [WART-11, WART-12, WART-16, WART-28]
---

## Why
The histogram (WART-34) needs a real statistical transform: binning by count, width, explicit thresholds, or a rule (Sturges, Scott, Freedman–Diaconis), with half-open bins `[a, b)` and the last bin closed, and non-finite values dropped with a warning (plan "MVP charts"). M3 is done "when bin counts match a reference implementation"; the reference is `numpy.histogram`. Solved when counts and edges match numpy-generated fixtures for 10 datasets.

## Scope
**In scope**
- `crates/wasmchart-core/src/transform/bin.rs`: `bin(values: &[f64], spec: Option<&BinsSpec>) -> Binned`.
- `crates/wasmchart-core/src/spec/histogram.rs`: a `pub fn validate_bins` holding only the rule unique to this ticket (the 1,001-threshold cap; the value rules — count ≥ 1, width finite and > 0, thresholds finite, strictly increasing, at least 2 — stay in WART-12), called as the last statement of WART-12's `Validate for HistogramSpec` (after WART-12's own bins checks, so those win). `pub` so that WART-35's `fixture_bench_bin` in `wasmchart-wasm` can call it.
- Constants in `crates/wasmchart-core/src/warnings.rs`: `NON_FINITE_DROPPED = "W020"`, `OUT_OF_RANGE_DROPPED = "W021"`, `BINS_CLAMPED = "W022"`; rows in `docs/warnings.md` (create it with X1's table if absent).
- `tests/fixtures/histogram/gen.py` (Python 3.12, numpy 2.x pinned exactly in `tests/fixtures/histogram/requirements.txt`), the generated fixtures `tests/fixtures/histogram/<dataset>.json` (committed; CI does not run Python), and `crates/wasmchart-core/tests/bin_numpy.rs`.

**Out of scope**
- `BinsSpec`, `BinMethod`, `HistogramSpec`, `BinsSpec`'s `Deserialize` (including its mismatch message, unknown keys and methods, and any precedence) and WART-12's bins rules and strings (`bins.count` ≥ 1, `bins.width` finite > 0, `bins.thresholds` finite, strictly increasing, length ≥ 2): WART-12 (X2). This ticket does not touch deserialization.
- Rect marks, count/density/percent, axes: WART-34.
- Performance (1M values < 50 ms): WART-35. No wall-clock tests here (X5).
- Stacked or grouped histograms, GPU binning (D14). Nice-rounding of edges.

## Behaviour
**Input.** `values: &[f64]` (the `values` column from WART-11; null arrives as NaN), `spec: Option<&BinsSpec>` already validated.

**Non-finite values.** NaN, +Inf, −Inf are removed first (also when inside explicit thresholds). If any: warning `{ code: NON_FINITE_DROPPED, path: "data.values", message: "<k> non-finite values dropped" }`. N = number of finite values.

**Count and rule methods** — follow numpy (`_get_outer_edges`, `_get_bin_edges`) exactly:
- Outer edges: `lo`, `hi` = min, max of the finite values; if `lo == hi`, edges become `lo − 0.5`, `hi + 0.5`; if N = 0, `0` and `1`.
- `{ count: n }`: n equal-width bins over the outer edges.
- Rule widths are computed from the **raw** finite data, not the widened edges: Sturges `ptp / (log2(N) + 1)`; Scott `(24·√π / N)^(1/3) · σ` (σ population, ddof 0); Freedman–Diaconis `2 · IQR · N^(−1/3)`, IQR = q75 − q25 with numpy's default linear percentiles. **If IQR is 0, Freedman–Diaconis uses the Sturges width instead** (P15), whether chosen by default or explicitly.
- If the width is finite and > 0, `n = ceil((last_edge − first_edge) / width)` computed in f64; otherwise `n = 1`. N = 0 with a rule → 1 bin over `[0, 1]` (numpy raises here for some rules; author choice).
- **Default** when `bins` is omitted: Freedman–Diaconis with the Sturges fallback (P15).
- Edges exactly as `numpy.linspace(first, last, n + 1)`: `step = (last − first) / n`, `e_k = first + k·step` for k < n, `e_n = last`.
- Assignment, numpy's uniform fast path: `k = floor((x − first) · n / (last − first))`; if `k == n`, `k = n − 1`; then if `x < e_k` decrement, else if `x ≥ e_{k+1}` and `k ≠ n − 1` increment.

**Width bins** `{ width: w }`: anchor `a = floor(lo / w) · w` (P16); `n = max(1, ceil((hi − a) / w))` in f64; edges `e_k = a + k·w` (multiplication, not accumulation). No ±0.5 widening. N = 0 → anchor 0, one bin `[0, w]`.

**Threshold bins** `{ thresholds: [t0 … tm] }`: the edges as given. Values outside `[t0, tm]` are dropped and counted: warning `{ code: OUT_OF_RANGE_DROPPED, path: "bins.thresholds", message: "<k> values outside the thresholds dropped" }` (P17).

**Width and threshold assignment:** numpy `searchsorted(edges, x, side='right') − 1` (Rust `partition_point(|e| *e <= x) − 1`), with `x == e_last` placed in the last bin.

**Max bins (P18):** for computed counts (count, rules, width), if `n > 1000` (compared in f64 before any cast), use `n = 1000`: count and rules → 1000 equal bins over the outer edges; width → 1000 equal bins over `[a, a + n·w]`. Warning `{ code: BINS_CLAMPED, path: "bins", message: "<n> bins requested, clamped to 1000" }` with `<n>` printed as an integer. Thresholds are never clamped; more than 1,001 is a validation error (below).

**Warning order:** non-finite, out-of-range, clamped. `Binned.total = sum(counts)` (finite, in-range values).

**Validation added here** (`validate_bins`, `SpecError`): `thresholds` with more than 1,001 values → `bins.thresholds: must have at most 1001 values`. It runs after WART-12's bins checks, so e.g. 1,002 non-increasing thresholds report WART-12's error.

Zero-width bins cannot occur: thresholds are strictly increasing (WART-12), degenerate ranges are widened, and `w > 0`.

Renderers: none (data space).

**Stated assumptions.**
- `bin` never errors or panics; its `spec` has passed WART-12 and `validate_bins`, and `None` means the default method. Ranges that overflow f64 (e.g. `±1e308`) are out of scope: no special case and no test, only no panics or out-of-bounds indexing.
- Scott's σ is a two-pass population variance (mean, then sum of squared deviations). A last-ULP difference from numpy that flips a `ceil` is a D12 block, not worked around.
- Freedman–Diaconis quantiles use numpy's linear method on a sorted copy: index `(N−1)·q`, linear interpolation between neighbours.
- `Binned.edges.len() == counts.len() + 1` always, including N = 0 and clamped cases.
- `validate_bins` reads only `BinsSpec::Thresholds` and returns `Ok` for the other variants.
- Warning messages use the plain count (`1 non-finite values dropped`), no singular form; the clamp warning's path is `"bins"`; `count: u32` is compared as f64 against 1000.
- 1,001 thresholds give 1000 bins and no clamp warning.
- The changeset is one `.changeset/*.md` naming both packages, `minor` (X12: `wasmchart-core` changes).
- numpy's fixtures are the authority; a disagreement with this ticket's prose is a D12 block.
- WART-12's `Validate for HistogramSpec` exists; this ticket only appends the `validate_bins` call as its last statement, leaving WART-12's other rules untouched.
- numpy takes the uniform fast path for integer `bins`; for the FD→Sturges fallback, clamped cases and `width`, `gen.py` passes explicit edges, so numpy uses `searchsorted`. If that moves a count by one at an edge in a computed-count case, it is a D12 block: no fixture edit, no workaround.
- Each fixture's `numpy_version` is the exact pinned numpy version string.
- `docs/warnings.md` rows are appended to the existing X1 table (`| Code | Message | When | Added by |`); if the file is missing, create it with that header.
- `Binned.total` and `counts` are `u64`.

## API
```rust
pub struct Binned {
    pub edges: Vec<f64>,        // len = counts.len() + 1
    pub counts: Vec<u64>,
    pub total: u64,             // = counts.iter().sum()
    pub warnings: Vec<ChartWarning>,   // WART-28
}
pub fn bin(values: &[f64], spec: Option<&BinsSpec>) -> Binned;
pub fn validate_bins(bins: &BinsSpec) -> Result<(), SpecError>;
```
TS types are unchanged (WART-12 generates them).

## Acceptance criteria
- [ ] `tests/fixtures/histogram/<dataset>.json` for 10 datasets, values from a Python port of WART-16's X11 generator (mulberry32 seed 42, Box–Muller; `gen.py` reproduces WART-16's `tests/fixtures/gen-golden.json`, uniforms exactly, normals within 1e−12): `uniform` (uniform, n 1000), `normal` (n 10,000), `lognormal` (exp(normal), n 10,000), `integers` (floor(uniform·21), n 500), `all-equal` (five × 3.0), `single` (one value 2.5), `empty`, `mixed-nonfinite` (100 normals plus NaN, Inf, −Inf, NaN), `tiny-spread` (1.0 + 1e−12·k, k 0..99), `large-offset` (1e15 + k, k 0..99). Each dataset uses a fresh seed-42 generator. Normals are drawn exactly as WART-16's golden file draws them, continuing the same stream past 1,000 values. `lognormal` is `exp` of the same normals as `normal`. `integers` is `floor(u·21)` from a fresh uniform stream. In `mixed-nonfinite` the four non-finite values (NaN, Inf, −Inf, NaN) are appended after the 100 normals, in that order.
- [ ] Each dataset has cases `default`, `count-10`, `count-1`, `sturges`, `scott`, `freedman-diaconis`, `thresholds` (6 values `linspace(lo − s/10, hi − s/10, 6)`), `width` (`w = s / 7`), where `lo`, `hi` are the finite min and max (0 and 1 if none) and `s = hi − lo`. When `s = 0`: for `thresholds` only, set `hi = lo + 1` (so `s = 1`), giving `linspace(lo − 0.1, lo + 0.9, 6)`; for `width`, `w = 1/7` with the real `lo`. `tiny-spread` uses the formulas unchanged. Schema: `{ "name", "numpy_version", "values": [number | null | "Infinity" | "-Infinity"], "cases": [{ "name", "bins": <BinsSpec JSON or null>, "edges", "counts", "total", "warnings": [{ "code", "path", "message" }] }] }` (NaN as `null`). `gen.py` drops non-finite values before numpy, applies the FD→Sturges fallback and the width anchor by passing explicit edges, builds `width` edges as `a + k·w` with `n = max(1, ceil((hi − a)/w))` in f64, mirroring the Rust formulas, applies the P18 clamp itself (computing `n` with the Rust formulas above and, if `n > 1000`, passing the 1,000 clamped edges and writing the `W022` warning), and writes the N = 0 rule cases by hand (1 bin, `[0, 1]`).
- [ ] `cargo test -p wasmchart-core --test bin_numpy`: reads `values` only from the fixture JSON (Rust never regenerates them); counts and `total` match exactly, edges within 4 ULP (distance on ordered f64 bit patterns; +0 and −0 equal; no absolute tolerance), warnings equal.
- [ ] Unit tests: a value on an interior edge lands in the upper bin; a value equal to the last edge lands in the last bin; FD on data with IQR 0 gives the Sturges count; width 5 on data in [7, 23] → edges `[5, 10, 15, 20, 25]`; thresholds `[0, 10]` with values `[−1, 5, 11]` → counts `[1]` and one `W021` warning with `2`; `count: 5000` → 1000 bins and one `W022` warning `5000 bins requested, clamped to 1000`; width `1e−9` over a spread of 1e6 → 1000 bins, no overflow.
- [ ] Validation tests through WART-12's deserialize-and-validate entry: 1,002 strictly increasing thresholds → `bins.thresholds: must have at most 1001 values`; 1,001 → valid, 1000 bins, no warning; 1,002 non-increasing → WART-12's error.
- [ ] `docs/warnings.md` has rows W020, W021, W022: Message = the message template (e.g. `<k> non-finite values dropped`), When = a one-line description of the trigger, Added by = `WART-33`.

## Testing
Native `cargo test` only. Fixture regeneration documented at the top of `gen.py` (`python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python gen.py`); regenerate only when a decision changes. If a fixture case cannot be matched under these rules, block per D12; never edit expected values by hand.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] One changeset for `@wasmchart/canvas` and `@wasmchart/gpu`, bump `minor` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`), titled per C2, squash-merged once all required checks are green (D16)

## Decisions
- Q: Generator streams per dataset? → A: Fresh seed-42 generator per dataset; normals as in WART-16's golden file, continuing past 1,000; `lognormal` = exp of `normal`'s normals; `integers` = floor(u·21) from a fresh uniform stream (junior default)
- Q: Position of non-finite values in `mixed-nonfinite`? → A: Appended after the 100 normals, in the listed order (junior default)
- Q: `docs/warnings.md` cells? → A: Message = template, When = one line, Added by = WART-33 (junior default)
- Q: Ranges overflowing f64? → A: Out of scope; no panic, no test (junior default)
- Q: How does `gen.py` build width edges? → A: `a + k·w`, `n` in f64, mirroring Rust (junior default)
- Q: Type name and owner of the bins spec? → A: WART-12's `BinsSpec`; this ticket adds only its own rules (repo: docs/decisions.md X2)
- Q: Who owns `BinsSpec`'s `Deserialize` and its messages? → A: WART-12; this ticket adds only the 1,001 rule (repo: docs/decisions.md X2; coordinator override)
- Q: Is `validate_bins` public? → A: Yes, `pub`, for WART-35 (coordinator override)
- Q: Thresholds/width cases when `s = 0`? → A: Thresholds: `hi = lo + 1`, i.e. `linspace(lo − 0.1, lo + 0.9, 6)`; width: `s = 1` with the real `lo` (coordinator override)
- Q: Who produces clamped fixture cases and their W022 warning? → A: `gen.py`, using the Rust formulas (coordinator override)
- Q: Order of WART-12's checks and `validate_bins`? → A: WART-12 first (junior default)
- Q: ULP comparison near zero; regenerate values in Rust? → A: Ordered-bits ULP, ±0 equal; values read from the fixture only (junior default)
- Q: Thresholds giving more than 1,000 bins? → A: Rejected in validation: `bins.thresholds: must have at most 1001 values`; P18's clamp applies only to computed counts (author)
- Q: Warning codes? → A: W020 `NON_FINITE_DROPPED`, W021 `OUT_OF_RANGE_DROPPED`, W022 `BINS_CLAMPED`, from WART-33's range (repo: docs/decisions.md X1)
- Q: Default bin method? → A: Freedman–Diaconis, Sturges when IQR is 0 (repo: docs/decisions.md P15)
- Q: Does the IQR-0 fallback apply to explicit `freedman-diaconis`? → A: Yes (author)
- Q: Width-bin anchor? → A: Largest multiple of the width ≤ the minimum (repo: docs/decisions.md P16)
- Q: Values outside thresholds? → A: Dropped and counted in one warning (repo: docs/decisions.md P17)
- Q: Maximum bins? → A: 1,000; computed counts clamped with a warning (repo: docs/decisions.md P18)
- Q: Width-bin overflow? → A: 1,000 equal bins over the same span (author)
- Q: Which range feeds rule widths, and N ≤ 1? → A: Follow numpy exactly: widths from raw data, widening only for edges; width not > 0 → 1 bin; N = 0 → 1 bin over `[0, 1]` (author)
- Q: Fixture data? → A: X11's generator, ported to Python (repo: docs/decisions.md X11)
- Q: Huge `n`? → A: Compared in f64 before casting; printed as an integer (junior default)
- Q: Fixture mismatch? → A: Block per D12; never edit expectations (junior default)
- Q: Fixture schema, thresholds and width per dataset? → A: As in the acceptance criteria (junior default)
- Q: Python and numpy versions? → A: Python 3.12, latest numpy 2.x pinned, recorded per fixture (junior default)
- Q: `total` and warning paths? → A: `total = sum(counts)`; paths as listed (junior default)
- Q: Quantile implementation? → A: Sort a copy with `total_cmp`; WART-35 may optimise (junior default)
- Q: Reference implementation? → A: `numpy.histogram` / `histogram_bin_edges` (author, from mvp-breakdown WART-33)
- Q: Stacked or grouped histograms? → A: Not in the MVP (repo: docs/decisions.md D14)
- Q: Changeset? → A: Both packages, `minor` (repo: docs/decisions.md X12)
- Q: Dependencies? → A: Every ticket whose deliverable is used (repo: docs/decisions.md T2)
- Q: How are PRs merged? → A: Squash-merge on green from the Linear branch (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- numpy source: `numpy/lib/_histograms_impl.py` (`_hist_bin_sturges`, `_hist_bin_scott`, `_hist_bin_fd`, `_get_outer_edges`, `_get_bin_edges`, `histogram`).
- Plan: "MVP charts" (histogram), "Developer API" (bins spec).

## Grooming log

### Round 1
- B1 >1,001 thresholds → rejected in validation: `bins.thresholds: must have at most 1001 values` (coordinator override)
- B2 warning codes → W020–W022, consts named by meaning (repo: docs/decisions.md X1; coordinator override)
- B3 type name/owner → WART-12's `BinsSpec` (repo: docs/decisions.md X2; coordinator override)
- B4 untagged serde errors → hand-written `Deserialize` (coordinator override)
- B5 rule widths → follow numpy exactly (coordinator override)
- C1 huge `n` → compared in f64 before casting (junior default)
- C2 large-offset / tiny-spread fixtures → numpy fast path reproduced; mismatch is a D12 block (junior default)
- C3 fixture schema → as in the acceptance criteria (junior default)
- C4 thresholds per dataset → derived from data (junior default)
- C5 Python/numpy → 3.12, numpy 2.x pinned (junior default)
- C6 `total` → `sum(counts)` (junior default)
- C7 changeset → both packages, `minor` (repo: docs/decisions.md X12)
- C8 quantiles → sort a copy; WART-35 may optimise (junior default)

### Round 2
- B1 conflicting `BinsSpec` messages → WART-12 owns `Deserialize` and its messages; hand-written `Deserialize` and new strings removed (repo: docs/decisions.md X2; coordinator override)
- B2 thresholds case with `s = 0` → `s = 1`; `tiny-spread` unchanged (coordinator override)
- B3 deserialize precedence → dropped with B1 (coordinator override)
- C1 check order → WART-12's checks first, then `validate_bins` (junior default)
- C2 ULP near zero → ordered-bits distance, ±0 equal (junior default)
- C3 `lognormal` values → read from the fixture only (junior default)
- WART-35 needs `validate_bins` → made `pub` here (coordinator override); generator literals now come from WART-16's golden file, so WART-30 is replaced by WART-16 in depends-on (repo: docs/decisions.md T2)

### Round 3
- B1 thresholds case with `s = 0` → `hi = lo + 1` for thresholds only: `linspace(lo − 0.1, lo + 0.9, 6)`; width uses `s = 1` with the real `lo` (coordinator override)
- C1 clamped fixtures → `gen.py` applies P18 and writes `W022` using the Rust formulas (coordinator override)
- C2 warnings.md cells → template message, one-line When, Added by WART-33 (junior default)
- C3 f64 overflow → out of scope; no panic, no test (junior default)
- C4 `gen.py` width edges → mirror Rust (`a + k·w`, `n` in f64) (junior default)
- Assumptions stated in the body (infallible `bin`, two-pass σ, linear quantiles, edges length, `validate_bins` scope, message forms, 1,001 thresholds, changeset, numpy authority) (junior default)

### Round 4
- C1 generator streams → fresh seed-42 per dataset; normals as WART-16's golden file, continuing past 1,000; `lognormal` = exp of `normal`'s normals; `integers` from a fresh uniform stream (junior default)
- C2 `mixed-nonfinite` order → non-finite values appended after the 100 normals, in listed order (junior default)
- Round-4 assumptions stated in the body (append to WART-12's `Validate`, numpy fast path vs explicit edges, `numpy_version`, warnings.md append, `u64` counts) (junior default)

### Round 5: READY
