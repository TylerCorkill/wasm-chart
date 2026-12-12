---
id: WART-52
title: Enforce size and speed budgets in CI
status: ready
groomed: 2026-12-11, 7 rounds
tracker: https://linear.app/theboiler/issue/WART-52
depends-on: [WART-4, WART-6, WART-7, WART-10, WART-32, WART-35, WART-43]
---

## Why
Size and speed are the reasons to pick this library. CI already reports sizes (WART-10) and perf numbers (WART-32, WART-35) but nothing stops a regression. Done when a PR that exceeds a size budget, or runs more than 2× slower than the committed CI speed baseline, fails a required CI check with a message naming the budget and the measured value.

**Start condition:** D11 is set by the owner after the WART-7 spike. This ticket starts only once the D11 row in `docs/decisions.md` holds a number (the gpu.wasm gzipped limit in KB, 1 KB = 1024 bytes). Check that first: if D11 still says "Not set yet" or holds anything but a number, do nothing else (no branch, no PR), leave the ticket in Todo and pick another. (author, round 2)

## Scope
**In scope**
- `budgets.json` at the repo root: the **only** file holding limits and CI baselines (X5). Nothing else hard-codes a limit; there is no `docs/perf/ci-baseline.json`.
- `scripts/budgets/check.mjs` (Node built-ins only, fails closed per C7): reads `budgets.json` (default the root file; `--budgets <file>` overrides) and `.budgets/measurements.json` (default; `--measurements <file>` overrides), prints a Markdown table to stdout and to `$GITHUB_STEP_SUMMARY` when set, prints `::error::` for failing rows, exits 1 on any breach, missing measurement (except below) or malformed file.
- `scripts/budgets/update-baseline.mjs --measurements <file> [--budgets <file>]` (`--budgets` defaults to the root `budgets.json`; round 5): rewrites the `ciBaselineMs` of every speed entry that has a value in the measurements file (no benchmarking of its own). An entry with no value (e.g. `gpu-webgpu` keys when CI has no WebGPU adapter) is left untouched, a warning naming it is printed, and the script still exits 0. Used in a PR when a slowdown is intended or the runner image changes. (junior default, round 2)
- `scripts/budgets/measure-size.mjs`: always writes `.budgets/measurements.json` (reads it first if present and merges; size keys overwrite on collision; an existing file that is not valid JSON or not a flat object of numbers → exit 1, fail closed per C7, round 3): `canvas-wasm-gzip`, `gpu-wasm-gzip` (gzip level 9 via Node's `zlib`, of the `packages/canvas/dist/canvas.wasm` and `packages/gpu/dist/gpu.wasm` bytes, as WART-4/WART-10 measure), and the three trimmed-line inputs from WART-43's `measureTrimmedLine` (`packages/trim/scripts/measure-trim.mjs`), which uses WART-43's method: all three on the same unstripped (pre-wasm-opt) canvas build `target/wasm-build/unstripped/canvas_bg.wasm`, retained = `twiggy dominators` retained size of `histogram_build`:
  - `canvas-wasm-trimmed-line` = `trimmedLine`, `canvas-wasm-trimmed-line:full-raw` = `fullRaw`, `canvas-wasm-trimmed-line:histogram-retained` = `histogramRetained` (raw bytes; same keys WART-43's test writes). `measure-size.mjs` **always** writes all three itself by calling `measureTrimmedLine`, whatever WART-43's test wrote; in the `budgets` job WART-43's test output is not used. (author, round 3)
  - twiggy is the same exact pin as WART-43 (C4).
- CI job `budgets` in WART-10's `ci.yml`, `needs: [build, perf]`: downloads `packages-dist` with `path: .` (WART-10's upload keeps the `packages/<pkg>/dist/` paths) and the `perf-measurements` artifact (WART-32's `.budgets/measurements.json`) into `.budgets/`, so it lands as `.budgets/measurements.json`; downloads `wasm-unstripped` (below) with `path: .` (its upload keeps `target/wasm-build/unstripped/canvas_bg.wasm`); (paths: junior default, round 6) installs twiggy with `cargo install twiggy --version <WART-43's pin> --locked` using the Rust cache; runs `measure-size.mjs` then `check.mjs`. Added to the required checks via `scripts/protect-main.sh` (re-run), per X19: the implementer runs it with their own `gh` auth after the baselines are committed and `budgets` is green on the PR, and before the squash-merge. If permission is denied, merge anyway and record the outstanding required-check step in the PR description. (junior default, round 6) Same triggers as the rest of `ci.yml`, with no `if:` conditions added. (junior default, round 2)
- WART-10's `build` job gains one step after `pnpm build`: `node packages/trim/scripts/build-unstripped.mjs`, and uploads `target/wasm-build/unstripped/canvas_bg.wasm` as artifact `wasm-unstripped`.
- Vitest tests in `scripts/budgets/check.test.mjs` and `update-baseline.test.mjs` (X12) with fixtures in `scripts/budgets/test/fixtures/`.

**Out of scope**
- Benchmarks themselves, their run counts and the `perf` job (WART-32, WART-35); speed on the owner's Mac (`docs/perf/`, D17).
- JS bundle size budgets; choosing limits (plan and D11).
- Enforcing who may change size limits (README note only).

## Behaviour
**Size budgets — fail the PR when exceeded (D17):**
| Key | Limit in `budgets.json` |
|---|---|
| `canvas-wasm-gzip` | `maxBytes: 153600` (150 KB, 1 KB = 1024) |
| `gpu-wasm-gzip` | `maxBytes` = `Math.ceil(D11 value × 1024)` (exact when D11 is a whole number of KB; rounded up otherwise, noted in the PR; author, round 4) |
| `canvas-wasm-trimmed-line` | `histogramShareSlack: 0.9`; passes when `canvas-wasm-trimmed-line` ≤ `canvas-wasm-trimmed-line:full-raw` − 0.9 × `canvas-wasm-trimmed-line:histogram-retained`, all raw bytes of the unstripped build (same rule and method as WART-43); `check.mjs` does the arithmetic. Any of the three missing → `measurement missing`; `full-raw` < `histogram-retained`, or any value not a positive number → fails as malformed. (junior default, round 2) |

**Speed — CI regression guard only (D17):** one entry per X5 key, exactly these 16 (round 3, junior default): 6 first-draw keys `line-first-draw-10k:<canvas|gpu-webgpu|gpu-webgl2>:dpr<1|2>`; 4 redraw keys `line-redraw-1m:<gpu-webgpu|gpu-webgl2>:dpr<1|2>` (no canvas redraw, as WART-32 defines); 6 binning keys `bin-1m:<default|count-30|sturges|scott|thresholds|width>` (as WART-35 defines), each `{ "ciBaselineMs": n, "factor": 2, "targetMs": 16|50 }`: `targetMs` 16 for every `line-*` key and 50 for every `bin-1m:*` key. (junior default, round 2) Fails when measured > `factor` × `ciBaselineMs` (strictly greater). `targetMs` is the plan target, shown as an informational column only, never checked in CI.
- Missing keys fail (`measurement missing`), except `gpu-webgpu` keys, which WART-32 omits (with a warning) when CI has no WebGPU adapter: those rows show `skipped (no WebGPU adapter)` (T1: the WebGPU lane is non-gating). Measurements without a budget entry are listed as `ignored` and don't fail.
- `gpu-webgpu` entries are in `budgets.json` with `ciBaselineMs: null` until a run with an adapter records them. Unmeasured → `skipped`; measured while the baseline is `null` or `0` → fails with `baseline not set`. Every other speed entry gets a real baseline in this ticket. (junior default, round 2)
- **Test fixtures** (author, round 5): every behaviour test passes `--budgets` with its own fixture budgets file in `scripts/budgets/test/fixtures/` next to its measurements fixture, so tests never depend on the root values. Only the no-literal scan reads the root `budgets.json`.
- **Missing inputs** (author, round 5): `measure-size.mjs` and `check.mjs` exit 1 naming the missing file (e.g. `packages/gpu/dist/gpu.wasm`, `budgets.json`) or tool (e.g. `twiggy`).
- The `budgets` job uses only the artifacts listed above; this ticket adds no new artifact. (round 5)
- Output format (round 5): the table and messages are free-form as long as they contain the strings the criteria check (`measurement missing`, `baseline not set`, `skipped (no WebGPU adapter)`, the budget key names, `::error::`).
- No automatic retry; the factor stays 2. A flaky failure is re-run by hand; an intended change goes through `update-baseline.mjs` in the PR.
- First baselines: open the PR, let CI produce the `perf-measurements` artifact, run `update-baseline.mjs --measurements <downloaded file>` on that single run, commit. The first CI run before that may fail `budgets`; that is expected. If a later run fails a speed row only through runner noise, re-run the job by hand; if needed, re-baseline from that new single run (never an average of runs) and note it in the PR. (junior default, round 4)

`budgets.json` shape:
```json
{
  "size": { "canvas-wasm-gzip": { "maxBytes": 153600 }, "gpu-wasm-gzip": { "maxBytes": 0 }, "canvas-wasm-trimmed-line": { "histogramShareSlack": 0.9 } },
  "speed": { "line-first-draw-10k:canvas:dpr1": { "ciBaselineMs": 0, "factor": 2, "targetMs": 16 } }
}
```
(`0` placeholders are replaced with real values in this ticket, except `gpu-webgpu` baselines, which stay `null` while CI has no adapter.)

## API
No public API change.

## Acceptance criteria
- [ ] Vitest: `check.mjs --measurements scripts/budgets/test/fixtures/over-size.json` exits 1 naming the size budget; `slow.json` (one key at 2.1× baseline) exits 1; `exactly-2x.json` exits 0; `under.json` exits 0; `missing.json` exits 1; `no-webgpu.json` (only `gpu-webgpu` keys missing) exits 0 with `skipped`; a malformed file exits 1.
- [ ] Vitest: `update-baseline.mjs` rewrites only `ciBaselineMs` values; an entry with no measurement is left untouched, a warning is printed, exit 0.
- [ ] Vitest: a fixture with a `gpu-webgpu` measurement but `ciBaselineMs: null` exits 1 with `baseline not set`; a trimmed-line fixture missing `:full-raw` exits 1 with `measurement missing`; one with `full-raw` < `histogram-retained` exits 1 as malformed.
- [ ] No numeric limit appears in `scripts/budgets/*.mjs` or workflow files: the Vitest suite reads every number currently in `budgets.json` (each `maxBytes`, `histogramShareSlack`, `ciBaselineMs`, `factor`, `targetMs`) and, **for those values with 3 or more significant digits or a decimal point** (e.g. `153600`, `0.9`, a baseline like `12.4` or `130`), asserts none appears as a numeric literal token in those files (`scripts/budgets/test/fixtures/` excluded). One- and two-digit integers (argv indexes, exit codes, gzip level 9, `factor` 2, `targetMs` 16/50, small baselines) are exempt from the literal scan. Instead, a separate test runs `check.mjs` against a `budgets.json` copy with `factor`/`targetMs` changed and asserts the result follows the file (so they are read from `budgets.json`), and one with `factor` removed asserts `check.mjs` throws. A missing `factor` is an error, never defaulted in code. (junior default, round 2; literal rule: author, round 4)
- [ ] `gpu-wasm-gzip.maxBytes` equals `Math.ceil(D11 value × 1024)`.
- [ ] `budgets` runs on the PR, writes the table to the job summary, and is a required check.
- [ ] Throwaway branch: a dummy export with a 200 KB pseudo-random static array behind a cargo feature `pad` on `crates/wasmchart-wasm` (the crate the canvas build compiles with `--features canvas`), enabled only in that branch's canvas build step, pads `canvas.wasm` past 150 KB gzipped; its PR fails `budgets` and is closed unmerged; the link is in this ticket's PR description.

## Testing
Vitest via the root config (X12). The CI job is verified on the PR and the throwaway PR.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] A "Budgets" section in the root `README.md` (`.budgets/` is git-ignored): reading the table, updating `ciBaselineMs`, and that size limits change only by owner decision
- [ ] No changeset (scripts and CI only; X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: GPU package size limit? → A: set by the owner after WART-7 in D11; wait until it has a value (repo: docs/decisions.md D11)
- Q: Which budgets fail PRs and where is speed measured? → A: size fails PRs; speed only > 2× the CI baseline in CI; real targets on the owner's Mac (repo: docs/decisions.md D17)
- Q: Where do limits and baselines live; measurement format and keys? → A: `budgets.json` only; flat `.budgets/measurements.json` with X5's keys (repo: docs/decisions.md X5)
- Q: Job layout and required check? → A: `budgets` in `ci.yml`, `needs: [build, perf]`, required via `protect-main.sh` (author)
- Q: Flaky speed rows? → A: no auto-retry; factor 2; re-run by hand (author)
- Q: Breach demonstration? → A: throwaway branch, PR closed unmerged (author)
- Q: WebGPU rows with no CI adapter? → A: skipped when WART-32 omits them (repo: docs/decisions.md T1; WART-32's contract)
- Q: Fail-closed scripts? → A: yes (repo: docs/decisions.md C7)
- Q: Trimmed-line measurement, units, gzip level, fixtures path, `targetMs`, unknown keys, first baseline, README location? → A: as in Scope/Behaviour (junior default)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: `update-baseline.mjs` for entries with no measurement; `gpu-webgpu` entries? → A: left untouched with a warning, exit 0; `gpu-webgpu` entries kept with `ciBaselineMs: null`; `baseline not set` if measured with no baseline (junior default, round 2)
- Q: Where does `perf-measurements` land and how are files merged? → A: downloaded into `.budgets/` as `measurements.json`; `measure-size.mjs` merges, size keys win (junior default, round 2)
- Q: How does the job get twiggy? → A: `cargo install twiggy --version <WART-43's pin> --locked` with the Rust cache (junior default, round 2)
- Q: Trimmed-line method? → A: WART-43's: all three numbers on the same unstripped (pre-wasm-opt) canvas build; retained = `twiggy dominators` retained size of `histogram_build`; same keys (author, round 2)
- Q: `targetMs` per key? → A: 16 for `line-*`, 50 for `bin-1m:*` (junior default, round 2)
- Q: Missing or inconsistent trimmed-line inputs? → A: missing → `measurement missing`; `full-raw` < retained → malformed (junior default, round 2)
- Q: Job triggers? → A: whatever `ci.yml` uses, no `if:` (junior default, round 2)
- Q: What does the no-literal check flag? → A: every number currently in `budgets.json`, as a literal in the scripts or workflows, fixtures excluded (junior default, round 2)
- Q: D11 gate? → A: start only once D11 holds a number; KB = 1024 bytes (author, round 2)
- Q: Which redraw and binning keys get entries? → A: 4 redraw (gpu-webgpu/gpu-webgl2 × dpr1/2), 6 first-draw, 6 `bin-1m:*` (WART-32, WART-35) (junior default, round 3)
- Q: Who writes `:full-raw`? → A: `measure-size.mjs` always writes all three trimmed-line keys; WART-43's test also writes all three (WART-43 edited) (author, round 3)
- Q: Malformed existing measurements file? → A: `measure-size.mjs` exits 1 (junior default, round 3)
- Q: Which literals does the no-literal check flag? → A: budget values with ≥ 3 significant digits or a decimal point; `factor`/`targetMs` checked by a read-from-file test (author, round 4)
- Q: Rounding of D11 × 1024? → A: `Math.ceil` (author, round 4)
- Q: Noisy first speed run? → A: re-run by hand, re-baseline from a single run, note in PR (junior default, round 4)
- Q: How do tests avoid the root `budgets.json`? → A: `--budgets <file>` on `check.mjs` and `update-baseline.mjs`; one fixture budgets file per behaviour fixture; only the no-literal scan reads the root file (author, round 5)
- Q: Throwaway padding? → A: canvas crate feature `pad`, 200 KB pseudo-random array, enabled only on the throwaway build step (author, round 5)
- Q: Missing file or tool? → A: exit 1 naming it (author, round 5)
- Q: New artifact? → A: none (author, round 5)
- Q: Output format? → A: free, as long as it contains the listed strings (author, round 5)
- Q: Where do the downloaded artifacts land? → A: both with `path: .`, keeping `packages/<pkg>/dist/` and `target/wasm-build/unstripped/canvas_bg.wasm` (junior default, round 6)
- Q: When and how is `protect-main.sh` run? → A: own `gh` auth, after baselines and a green `budgets`, before the merge; on permission denied, merge and note the outstanding step in the PR (junior default, round 6, X19)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Assumed (round 6): do not start until D11 holds a number; WART-43's `build-unstripped.mjs` and `measureTrimmedLine` exist; a size passes when measured ≤ `maxBytes` (bytes); the `pad` feature lives only on the throwaway branch and is never merged; only the 16 speed keys get entries, and any other measured key shows as `ignored` in the table.
- Assumed (round 4): `packages-dist` holds `packages/<pkg>/dist/<pkg>.wasm`; the `build` job's `pnpm build` leaves `target/wasm-build/canvas.wasm` for `build-unstripped.mjs`; `perf-measurements` has 10 line keys (8 without WebGPU) plus 6 `bin-1m:*` keys; this PR adds `.budgets/` to `.gitignore` if missing; `budgets` is added to `protect-main.sh` only after baselines are committed and the check is green on the PR (WART-10's order).
- KB = 1024 bytes in every budget and log line.
- Assumed: `canvas.wasm`/`gpu.wasm` at `packages/<pkg>/dist/`, produced by WART-10's `build` job; `.budgets/` git-ignored; the README "Budgets" section goes in the root `README.md`; the twiggy pin is copied from WART-43; speed baselines are the single-run values from this PR's CI `perf-measurements`, committed via `update-baseline.mjs`; `gpu-webgpu` baselines stay `null`.
- Plan "Quality budgets enforced in CI".

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: where baselines live → X5
- B2: measurement format and keys → X5
- B3: trimmed-line measurement → junior default (X14)
- B4: job layout and required check → author: `budgets` in `ci.yml`, `needs: [build, perf]`, required via `protect-main.sh`
- B5: first baselines and missing WebGPU rows → junior default (X14); missing `gpu-webgpu` rows skipped per T1 and WART-32's contract
- B6: flaky speed rows → author: no auto-retry, factor 2
- C1: fixture paths → junior default (X14); X12
- C2: plan targets column → junior default (X14)
- C3: units and gzip level → junior default (X14)
- C4: breach PR → author: throwaway branch, PR closed unmerged
- C5: unknown metrics → junior default (X14)
- C6: README location → junior default (X14)
- C7: guarding size limits → junior default (X14)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: unmeasured entries left untouched with a warning; `gpu-webgpu` baselines `null`; `baseline not set` rule → junior default
- B2: `perf-measurements` downloaded into `.budgets/`; `measure-size.mjs` merges, size keys win → junior default
- B3: `cargo install twiggy` with WART-43's pin and the Rust cache → junior default
- WART-43 round 2 B1 (author): trimmed-line method is WART-43's, all three numbers on the same unstripped canvas build; `build` job uploads `wasm-unstripped`
- C1: `targetMs` 16 for line, 50 for bins → junior default
- C2: missing input → `measurement missing`; inconsistent → malformed → junior default
- C3: same triggers, no `if:` → junior default
- C4: no-literal check defined → junior default
- C5: start only once D11 holds a number (KB = 1024) → author override
- Assumptions made explicit: `dist/` paths; gzip level 9 via `zlib`; `--measurements` on `check.mjs` and `update-baseline.mjs`; `.budgets/` git-ignored; unknown unmeasured keys fail; README in the root

### Round 3
Verdict: NOT READY (no blocking questions). Folded:
- C1: exact 16 speed keys; no canvas redraw → junior default
- C2: six `bin-1m:*` keys listed → junior default
- C3: `measure-size.mjs` always writes all three trimmed-line keys → author
- C4: malformed existing file → exit 1 → junior default
- KB = 1024 stated (global rule)
- Assumptions made explicit in Notes

### Round 4
Verdict: NOT READY. Folded:
- B1: literal scan limited to values with ≥ 3 significant digits or a decimal point; `factor`/`targetMs` verified by a read-from-`budgets.json` test, missing `factor` throws → author
- C1: `maxBytes = Math.ceil(D11 × 1024)` → author
- C2: noisy run → re-run, single-run re-baseline, note in PR → junior default
- Assumptions made explicit in Notes

### Round 5
Verdict: NOT READY. Folded:
- B1: `--budgets <file>` on `check.mjs`/`update-baseline.mjs`, default root; per-fixture budgets files; only the no-literal scan reads the root → author
- C1: crate feature `pad`, 200 KB pseudo-random array, throwaway build step only → author
- C2: exit 1 naming the missing file or tool → author
- C3: no new artifact → author
- C4: free-form output containing the listed strings → author

### Round 6
Verdict: NOT READY. Folded:
- C1: download `packages-dist` and `wasm-unstripped` with `path: .`, paths kept → junior default
- C2: `protect-main.sh` with own `gh` auth after baselines and green `budgets`, before merge; on denial merge and note it (X19) → junior default
- Assumptions made explicit in Notes

### Round 7: READY
