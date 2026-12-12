---
id: WART-35
title: Meet the binning performance budget
status: ready
groomed: 2026-12-11, 4 rounds
tracker: https://linear.app/theboiler/issue/WART-35
depends-on: [WART-10, WART-12, WART-16, WART-32, WART-33, WART-56]
---

## Why
The plan's quality budget says binning 1M values takes under 50 ms. The histogram is a headline use of wasm (heavy numeric work), so this budget is the proof. This ticket adds the binning cases to WART-32's perf page and script, optimises `bin` until Chrome on a Mac meets the budget, and commits the numbers. Limits, CI baselines and failing PRs are WART-52's (X5).

## Scope
**In scope**
- `crates/wasmchart-wasm/src/bench.rs` (created by WART-32): add `#[cfg(feature = "fixtures")] #[wasm_bindgen] pub fn fixture_bench_bin(values: &[f64], spec: JsValue) -> Result<u32, JsValue>`. `fixtures` is the only test feature (X15), and the test wasm from `pnpm build:wasm:test` uses the release profile and wasm-opt settings, so it measures what ships.
- `examples/perf/` (WART-32's page): case `bin-1m` with `?method=default|count-30|sturges|scott|thresholds|width`. The page imports the glue `/packages/conformance/wasm/canvas.test.js` directly and initialises it with the `.test.wasm` URL (X15); `examples/perf`'s Vite config sets `server.fs.allow` to the repo root.
- `scripts/perf.mjs` (WART-32's), extended without a flag: every run executes all cases (line and binning), and each group writes its own doc between its own markers (`docs/perf/line.md` by WART-32, `docs/perf/binning.md` here). Any failed case exits non-zero in `--ci`; keys merge with the line keys. `--mac` exits 0 if Chrome ran all six bin cases, whatever the medians (the 50 ms bar is judged from the table), and non-zero if Chrome did not run. The script does not build: run `pnpm build:wasm:test` first; it fails fast with a clear message if the `.test.wasm` file is missing. `binning.md` table: one row per method × browser; columns browser and version, method, median, p90, min, max (ms); a machine header above it (model, chip, RAM, macOS, date). Run the six `bin-1m` cases in `--ci` (Chromium) and `--mac` (Chrome, Firefox, Safari); `--mac` rewrites the table between `<!-- perf:table:start -->`/`<!-- perf:table:end -->` in `docs/perf/binning.md`, keeping hand-written notes.
- WART-32's CI `perf` job: run `pnpm build:wasm:test` before `perf.mjs --ci` (or download the `test-wasm` artifact, X15).
- Optimisations in `crates/wasmchart-core/src/transform/bin.rs`, e.g. quantiles via `select_nth_unstable` instead of a full sort, one pass for min/max/mean/variance, no per-value allocation. Safe Rust only: no new crates, no `unsafe`, no wasm SIMD. The bar is `cargo test -p wasmchart-core --test bin_numpy` passing unchanged (counts exact, edges within 4 ULP); output need not be bit-identical to the pre-optimisation `bin`, and warning order, NaN/out-of-range handling and the quantile definition stay as WART-33 specifies.

**Out of scope**
- `budgets.json`, baselines, the `budgets` job and required checks: WART-52 (X5). No `docs/perf/ci-baseline.json`.
- The perf page skeleton, `perf.mjs` modes and the `perf` job: WART-32.
- The release-export check: WART-56's `check-no-fixtures` already fails if a release wasm exports any `fixture_` name (X15); no new script.
- Line budgets (WART-32); histogram render time; GPU compute or worker binning (D14).

## Behaviour
**`fixture_bench_bin`.** `spec` `null` or `undefined` → `None` (default method); otherwise parsed as WART-12's `BinsSpec` with the path-aware parser and checked with WART-33's `pub fn validate_bins` (made `pub` by WART-33 for this call); an invalid spec returns `Err({ path, message })`. wasm-bindgen copies the `Float64Array` into wasm memory (the one copy an app pays). It runs `bin(values, spec)` and returns `(counts.len() as u64 + total) as u32`, so the work cannot be optimised away.

**Data (X11):** `tests/fixtures/gen.ts`, seed 42, 1,000,000 `normal()` values (N(0, 1)) in a `Float64Array`, generated before timing. `lo`, `hi` = min and max of the data, computed in the page.

**Methods:** `default` (`null`), `count-30` (`{ count: 30 }`), `sturges`, `scott`, `thresholds` (`linspace(lo, hi, 31)`, so no value is dropped), `width` (`{ width: (hi − lo) / 30 }`).

**Timing:** one page load per method. Init the test glue first. 3 warm-up calls, then 20 timed calls of `performance.now()` around `fixture_bench_bin(values, spec)` (copy included); median, p90 (nearest rank), min, max in ms (WART-52's method).

**Keys (X5):** `bin-1m:<default|count-30|sturges|scott|thresholds|width>` in `.budgets/measurements.json`.

**Budget met (D17)** = median < 50 ms in **Chrome** on a Mac for all six methods; Firefox and Safari recorded, not required. The implementer runs `--mac` on the Mac they have and names it (model, chip, RAM, macOS) in the PR; the owner re-runs before closing M3. A missing browser or driver gives "not run" rows. On CI only WART-52's regression guard applies.

Renderers: none.

**Stated assumptions.**
- `fixture_bench_bin` is needed only in the canvas test wasm (`canvas.test.js`); the page uses that glue.
- Each `.budgets/measurements.json` value is the median in ms.
- Warm-ups and timed calls reuse the same `Float64Array`; each call pays the copy into wasm memory.
- WART-33's signature is `bin(values: &[f64], spec: Option<&BinsSpec>) -> Binned`; the bench passes `spec.as_ref()`.
- If profiling shows no optimisation is needed, only `fixtures` code and numbers are committed, with no changeset (X12).

## API
No public API change. `fixture_bench_bin` exists only with `--features fixtures`.

## Acceptance criteria
- [ ] `node scripts/perf.mjs --ci` adds the six `bin-1m:*` keys to `.budgets/measurements.json`, each a positive number; the `perf` job uploads it.
- [ ] `node scripts/perf.mjs --mac` writes the table in `docs/perf/binning.md`; the committed file shows Chrome medians < 50 ms for all six methods, plus Firefox and Safari rows, with the machine details.
- [ ] wasm-bindgen-test (`--features canvas,fixtures`): `fixture_bench_bin` on 1,000 values with `{ count: 10 }` on values `0..999` as f64 (all finite) returns `10 + 1000`; with `null` it runs the default; with `{ count: 0 }` it returns `Err` with path `bins.count`.
- [ ] `cargo test -p wasmchart-core --test bin_numpy` passes unchanged.
- [ ] WART-56's `check-no-fixtures` passes on the release `dist/*.wasm` (no `fixture_bench_bin`).

## Testing
`scripts/perf.mjs` (Playwright Chromium in CI; selenium-webdriver on a Mac); native `cargo test` for correctness; optional `cargo bench` (criterion) on `bin` locally, not in CI. No wall-clock assertions in tests (X5).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] `docs/perf/binning.md` notes what was optimised, or "none needed" with the numbers if WART-33's `bin` already meets the budget (optimise only what profiling shows)
- [ ] One changeset for `@wasmchart/canvas` and `@wasmchart/gpu`, bump `minor` (X12); required because `bin.rs` (wasmchart-core) changes. If no optimisation was needed and only `fixtures` code changed, no changeset (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`), titled `perf(core): meet 1M binning budget (WART-35)` (C2), squash-merged once all required checks are green (D16)

## Decisions
- Q: `--mac` exit code? → A: 0 if Chrome ran all six cases, whatever the medians; non-zero if Chrome didn't run (junior default)
- Q: Data for the `10 + 1000` test? → A: `0..999` as f64 (junior default)
- Q: Who builds the test wasm for `--mac`? → A: Run `pnpm build:wasm:test` first; the script fails fast if missing (junior default)
- Q: `binning.md` table layout? → A: Row per method × browser; browser/version, method, median, p90, min, max; machine header (junior default)
- Q: Hardware and CI's role? → A: A Mac via the committed script (owner's Apple Silicon Mac for the final numbers), numbers under `docs/perf/`; CI is a regression guard only (repo: docs/decisions.md D17)
- Q: Where do baselines live, what are the keys, who owns the perf job? → A: `budgets.json` (WART-52); flat `.budgets/measurements.json` with `bin-1m:<method>` keys; WART-32 owns the page, script and job (repo: docs/decisions.md X5)
- Q: Which build is measured? → A: The `fixtures` test wasm, built with the release profile and wasm-opt (repo: docs/decisions.md X15)
- Q: How is it checked that the bench export never ships? → A: WART-56's `check-no-fixtures` covers every `fixture_` export (repo: docs/decisions.md X15)
- Q: Which browser must meet 50 ms? → A: Chrome; Firefox and Safari recorded (repo: docs/mvp-breakdown.md WART-35)
- Q: Measurement method? → A: Median of 20 after 3 warm-ups (repo: docs/tickets/WART-52-enforce-size-and-speed-budgets.md)
- Q: Data generator? → A: X11's mulberry32 + Box–Muller, seed 42, N(0, 1) (repo: docs/decisions.md X11)
- Q: Default method? → A: Freedman–Diaconis with the Sturges fallback (repo: docs/decisions.md P15)
- Q: Does timing include the JS → wasm copy? → A: Yes (author)
- Q: `fixture_bench_bin` spec contract? → A: `null`/`undefined` → default; otherwise parsed and validated; errors returned as `{ path, message }` (junior default)
- Q: Width and thresholds parameters? → A: `(hi − lo) / 30` and `linspace(lo, hi, 31)` from the data (junior default)
- Q: Return value? → A: Bin count plus `total`, so the work is kept (author)
- Q: Correctness bar for optimisations? → A: `bin_numpy` passing unchanged (exact counts, edges within 4 ULP); bit-identical output to the old `bin` not required; every other behaviour WART-33 specifies is preserved (coordinator override; junior default)
- Q: How does `fixture_bench_bin` reach `validate_bins`? → A: WART-33 makes it `pub` (coordinator override)
- Q: No optimisation needed? → A: Allowed; record "none needed" (junior default)
- Q: `--ci` failures and key merging? → A: Any failed case exits non-zero; keys merge (junior default)
- Q: How does `perf.mjs` select binning vs line cases? → A: No flag; every run executes all cases; each group writes its own doc between its own markers (coordinator override)
- Q: Crates, `unsafe`, SIMD? → A: None (junior default)
- Q: `binning.md` layout? → A: Generated table between markers; hand-written notes kept (junior default)
- Q: Selenium and driver versions? → A: Latest stable, pinned in `examples/perf`'s `package.json` (junior default)
- Q: One page load per method? → A: Yes, same seed (junior default)
- Q: Merging with numbers from another Mac, or a miss? → A: Any Mac, named in the PR; a miss on the implementer's Mac is a D12 block; an owner re-run miss becomes a new ticket (repo: docs/decisions.md D17, D12; junior default)
- Q: GPU compute or workers? → A: Not in the MVP (repo: docs/decisions.md D14)
- Q: Changeset? → A: Both packages, `minor` (repo: docs/decisions.md X12)
- Q: Dependencies? → A: Every ticket whose deliverable is used (repo: docs/decisions.md T2)
- Q: How are PRs merged? → A: Squash-merge on green from the Linear branch (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12). A budget that cannot be met after reasonable optimisation is such a case: commit the actuals in `docs/perf/binning.md` and block.

## Notes
- Plan: "Quality budgets" (bin 1M values under 50 ms).
- WART-1 (`docs/spikes/ts-vs-wasm.md`) measures a similar binning workload.

## Grooming log

### Round 1
- B1 baselines → `budgets.json` (WART-52); no `ci-baseline.json` (repo: docs/decisions.md X5; coordinator override)
- B2 measurements format and keys → flat `.budgets/measurements.json`, `bin-1m:<method>` (repo: docs/decisions.md X5)
- B3 `perf` job → WART-32 owns it; this ticket adds its cases (repo: docs/decisions.md X5; coordinator override)
- B4 export check → WART-56's `check-no-fixtures` covers it, no new script (repo: docs/decisions.md X15; coordinator override)
- B5 bench build → `fixtures` test wasm, release profile and wasm-opt (repo: docs/decisions.md X15)
- B6 spec contract → `null`/`undefined` → default; parsed and validated (junior default)
- B7 width/thresholds params → `(hi − lo)/30`, `linspace(lo, hi, 31)` (junior default)
- B8 generator → X11 mulberry32 + Box–Muller, N(0, 1) (repo: docs/decisions.md X11; coordinator override)
- B9 pass/fail and a miss → D17 rule; miss is a D12 block (repo: docs/decisions.md D17, D12)
- C1 return value → bin count plus `total` (author)
- C2 WART-33 TBD → settled (validation error) (coordinator override)
- C3 numeric differences → fixtures must still match exactly (junior default)
- C4 `binning.md` layout → generated table plus hand-written notes (junior default)
- C5 driver versions → latest stable, pinned in `examples/perf`'s `package.json` (junior default)
- C6 page loads → one per method, same seed (junior default)
- C7 changeset → both packages, `minor` (repo: docs/decisions.md X12)
- C8 PR title → `perf(core): …`; Mac model, chip, RAM, macOS named (repo: docs/decisions.md C2)

### Round 2
- B1 `validate_bins` visibility → WART-33 makes it `pub`; WART-35 calls it (coordinator override)
- B2 correctness bar → `bin_numpy` unchanged (4 ULP edges); bit-identical not required (coordinator override)
- C1 behaviours to preserve → everything WART-33 specifies and the fixtures cover (junior default)
- C2 no optimisation needed → allowed; "none needed" with numbers (junior default)
- C3 `--ci` failure and keys → non-zero exit on any failed case; keys merge (junior default)
- Generator now comes from WART-16, replacing WART-30 in depends-on (repo: docs/decisions.md T2)

### Round 3
- B1 case selection in `perf.mjs` → no flag; all cases every run; `line.md` and `binning.md` each written between their own markers (coordinator override)
- B2 `--mac` exit code → 0 if Chrome ran all cases; non-zero otherwise; bar judged from the table (junior default)
- C1 test data → values `0..999` (junior default)
- C2 test wasm for `--mac` → built manually first; script fails fast if missing (junior default)
- C3 `binning.md` layout → row per method × browser, timing columns, machine header (junior default)
- Assumptions stated in the body (canvas-only export, median values, reused array, `bin` signature, no-changeset case) (junior default)

### Round 4: READY
