---
id: WART-1
title: Benchmark TypeScript vs Rust/wasm for heavy chart work
status: ready
groomed: 2026-12-11, 2 rounds
tracker: https://linear.app/theboiler/issue/WART-1
depends-on: [WART-4]
---

## Why
The owner chose Rust/wasm for the engine (D1). This benchmark records, for the record and not as a gate, how Rust/wasm compares with plain TypeScript on the two heaviest MVP workloads, including the cost of copying data into wasm memory (which every `setData` pays: 8 MB per 1M f64 values), and what each costs in download size. Solved when `docs/spikes/ts-vs-wasm.md` holds the timings on Chrome, Firefox and Safari and the sizes.

## Scope
**In scope**
- `bench/ts-vs-wasm/` (private workspace package `wasmchart-bench-ts-vs-wasm`, Vite page; add `"bench/*"` to `pnpm-workspace.yaml` `packages`):
  - `src/kernels.ts`: TS implementations.
  - `crate/` (workspace member `wasmchart-bench`, `publish = false`, `crate-type = ["cdylib"]`; add `"bench/*/crate"` to Cargo workspace `members`): Rust implementations exported with `wasm-bindgen`.
  - `index.html` + `src/main.ts`: runs the benchmark and prints a results table and JSON.
  - `scripts/build.mjs`: `import { buildWasm } from '../../../scripts/build-wasm.mjs'` (WART-4) and call `buildWasm({ crate: 'wasmchart-bench', features: [], outDir: <repo>/bench/ts-vs-wasm/wasm, outName: 'bench' })`. No copied build steps. `bench/ts-vs-wasm/wasm/` is gitignored.
  - The page loads the wasm with the glue's default init and Vite's `?url` import: `import wasmUrl from '../wasm/bench.wasm?url'; await init({ module_or_path: wasmUrl })`.
  - The crate uses the same wasm-bindgen pin as the workspace, inherits workspace lints, and uses no SIMD or target-feature flags.
  - `scripts/sizes.mjs` (committed): prints raw and gzip (level 9) bytes for each piece (TS kernels bundle, `bench.wasm`, minified glue JS) and the gzip sum of the wasm side.
  - `tests/kernels.test.ts` (vitest) and a `typecheck` script (`tsc --noEmit`); add `bench/*/tests/**/*.test.ts` to the root `vitest.config.ts` `include`.
  - root script `bench:ts-vs-wasm`: runs `scripts/build.mjs`, then `vite build` and `vite preview` for the bench package (production build; no COOP/COEP headers).
- `docs/spikes/ts-vs-wasm.md` with results.
- Start only after WART-4 has merged (this ticket is blocked until then).

**Out of scope**
- Changing the engine based on results (D1: not a gate).
- The real binning transform (WART-33) or line geometry (WART-30); kernels here are self-contained and may be simpler.
- Performance budgets in CI (WART-32, WART-35, WART-52). Running the benchmark in CI.
- Zero-copy views into wasm memory (plan: revisit later if the copy matters).

## Behaviour
**Data.** Deterministic: PRNG mulberry32 with seed `42`, generating 1,000,000 values. Histogram input: approx. normal values (sum of 4 uniforms, scaled to mean 100, sd ≈ 15) as a `Float64Array`. Line input: `x[i] = i` and `y[i]` = a random walk with step `uniform() - 0.5`, both `Float64Array`. Draw order from the one PRNG stream: histogram data first, then the line data. Data is generated once in TS and the same arrays go to both implementations. The implementer names the exported Rust functions and signatures.

**Kernel 1, histogram binning** (both languages, same algorithm): find min and max in one pass; 50 equal-width bins over [min, max]; bins half-open `[a, b)`, last bin closed; non-finite values skipped; output `Uint32Array(50)` of counts.

**Kernel 2, line geometry**: map each point through linear scales x: [xmin, xmax] → [0, 1000], y: [ymin, ymax] → [500, 0] (extents computed in the kernel), writing an interleaved `Float32Array(2_000_000)` `[x0, y0, x1, y1, …]`.

**What is timed** (`performance.now()`), each kernel separately:
- TS: compute only (input already a `Float64Array`).
- wasm, three numbers: `copy` = `alloc_f64(len)` **plus** `new Float64Array(memory.buffer, ptr, len).set(src)`, both inside the timed region (for the line kernel, both `x` and `y` arrays); `compute` = the wasm call; `total` = copy + compute + reading the result out (`Uint32Array` copy for bins; for geometry, the `Float32Array` view is created after the call returns, no copy). Exported `free_f64(ptr, len)` and `free_result()` release memory after each run, outside the timed region.
- Procedure per browser: a **Run** button starts it; for each kernel all TS runs, then all wasm runs: 3 warm-ups, then 20 measured runs. Report median (for an even count, the mean of the two middle values), min and max. Results appear in a table and as JSON in a read-only `<textarea>` for copying. Reload between browsers; keep the tab in the foreground.
- Edge cases in the kernels: if the data range is zero (max == min), every value maps to the start of the range (bin 0; pixel 0 for x, 500 for y). The implementer picks the unit-test inputs.

**Correctness check** before timing: bin counts identical between TS and wasm; geometry values equal within 1e-3 output pixels (after both sides write to `Float32Array`). The page shows `MISMATCH` and does not time if they differ.

**Sizes** (gzip level 9): TS kernels bundled and minified with esbuild (`esbuild src/kernels.ts --bundle --minify --format=esm`); wasm side = optimised `.wasm` + its wasm-bindgen glue JS (minified the same way), reported separately and summed.

**Timer resolution**: browsers coarsen `performance.now()` without cross-origin isolation; the doc states the observed resolution per browser.

**Machine and browsers (D17)**: the official numbers come from the owner's Mac (Apple Silicon) with the latest stable desktop Chrome, Firefox and Safari. The implementer runs the benchmark on whatever Mac they have, commits those numbers to the doc marked `provisional: <machine>`, and notes the machine in the PR; the owner re-runs `pnpm bench:ts-vs-wasm` on their Mac and replaces the numbers before M0 closes. Record machine model, chip, RAM, macOS version, browser versions, and that the machine was on mains power. In the doc, each browser heading has one line `provisional: <machine>` until the owner's re-run. If a browser cannot be measured at all, its section says `not measured (provisional)` and the PR still merges (D17).

## API
None (bench-only code, not shipped).

## Acceptance criteria
- [ ] `pnpm bench:ts-vs-wasm` builds and serves the page; it shows the correctness check passing and a results table.
- [ ] `docs/spikes/ts-vs-wasm.md` contains, for Chrome, Firefox and Safari: median/min/max (ms) over 20 runs for TS compute, wasm copy, wasm compute, wasm total, for each kernel.
- [ ] The doc contains the output of `node bench/ts-vs-wasm/scripts/sizes.mjs` (raw + gzip per piece, gzip sum) and the environment details.
- [ ] The doc includes the raw JSON output for each browser (collapsed `<details>` block is fine) and states seed, data size and run counts.
- [ ] `cargo test --workspace` and `pnpm build` still pass with the bench crate in the workspace, and `canvas.wasm`/`gpu.wasm` are unchanged: run `pnpm build:wasm` before adding the bench crate and again after, and compare the two `reports/wasm-sizes.json` files byte for byte (importing `buildWasm` does not write that file).

## Testing
A Rust unit test in `bench/ts-vs-wasm/crate` checks bin counts on a 10-value input with a known answer (including a value equal to max landing in the last bin). A vitest test checks the TS kernel on the same input.

## Definition of done
- [ ] Acceptance criteria met; doc merged (numbers may be provisional per D17; the owner's re-run is not a blocker for merging).
- [ ] The doc ends with a short "Observations" paragraph (facts only: TS/wasm ratios, where copy cost dominates; no comparison with budgets). No recommendation is required (D1).
- [ ] PR opened from the branch Linear names for this issue (`gitBranchName`) and squash-merged once all required checks are green; no PR waits for the owner (D16).

## Decisions
- Q: Is this a go/no-go for Rust? → A: No; Rust/wasm is decided; this is a measurement for the record. (repo: docs/decisions.md D1)
- Q: Which browsers? → A: Chrome, Firefox, Safari (desktop); from the D5 baseline. (repo: docs/decisions.md D5)
- Q: Which machine gives the official numbers? → A: The owner's Apple Silicon Mac with latest stable Chrome, Firefox, Safari; until then the implementer's Mac, noted in the PR and marked provisional in the doc; the owner re-runs before M0 closes. (repo: docs/decisions.md D17)
- Q: How is the bench wasm built and loaded? → A: `buildWasm` from WART-4, output to `bench/ts-vs-wasm/wasm/` (gitignored); loaded with the glue init and a Vite `?url` import. (author)
- Q: What exactly is the timed `copy`? → A: alloc + `.set`, both arrays for the line kernel; `free_f64`/`free_result` after and outside the timing; the `Float32Array` view is made after the call. (author)
- Q: How are runs started and captured? → A: Run button, copyable JSON textarea, `vite build` + `vite preview`, no COOP/COEP; timer resolution noted in the doc. (author)
- Q: Where do the TS tests run? → A: Root vitest include gains `bench/*/tests/**/*.test.ts`; the bench package has a typecheck script. (author)
- Q: How are sizes measured and what is "unchanged"? → A: Committed `scripts/sizes.mjs` (raw + gzip per piece, gzip sum); unchanged = byte-identical `reports/wasm-sizes.json`. (author)
- Q: What if a browser can't be measured? → A: Mark it "not measured (provisional)" and still merge. (repo: docs/decisions.md D17)
- Q: Start before WART-4 merges? → A: No; blocked until then. (author)
- Q: Test data, zero range, median definition, run order, crate settings, observations scope, provisional marking? → A: Implementer picks test inputs; zero range maps to the range start; median of an even count = mean of the two middle values; TS block then wasm block, 3 warm-ups + 20; same wasm-bindgen pin, workspace lints, no SIMD; ratios only, no budget comparison; one `provisional:` line per browser heading. (author)
- Q: Bench test location given X12? → A: `bench/ts-vs-wasm/tests/`, with `bench/*/tests/**/*.test.ts` added to the root Vitest include next to X12's globs; the bench is private, so no changeset. (author; repo: docs/decisions.md X12)
- Q: Any timing assertions in tests? → A: None; timings are only recorded in the doc. (repo: docs/decisions.md X5)
- Q: Who merges, and how? → A: The implementer opens a PR from the Linear branch and squash-merges it on green; the owner may review after merge. (repo: docs/decisions.md D16)
- Q: What if CI (WART-10) has not merged yet? → A: Then there are no required checks; squash-merge once the acceptance criteria pass locally and say so in the PR. (author)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (repo: docs/decisions.md D12)

## Notes
- Plan: "Key decisions → Data boundary" (copy once; expose views into wasm memory if profiles show the copy matters) and "Quality budgets" (bin 1M values < 50 ms).
- Known risk from `docs/mvp-breakdown.md`: data copy on every `setData`.
- Requires a Mac (for Safari).

## Grooming log

### Round 1
- B1 build pipeline → reuse `buildWasm`, out to `bench/ts-vs-wasm/wasm/`, load via init + Vite `?url`. (author)
- B2 timed copy region → alloc + `.set` timed; frees outside timing; view after call. (author)
- B3 runs/capture → Run button, JSON textarea, build + preview, no COOP/COEP; timer resolution in doc. (author)
- B4 vitest location → root include extended; bench typecheck script. (author)
- B5 sizes → committed `sizes.mjs`; byte-exact `wasm-sizes.json` comparison. (author)
- B6 unmeasurable browser → "not measured (provisional)", still merge. (repo D17)
- C1 start timing → wait for WART-4. (author)
- C2–C7 → junior's guesses, written into Behaviour/DoD: implementer picks test inputs; zero range maps to range start; median of even count = mean of middle two; TS block then wasm block, 3 warm-ups + 20; same wasm-bindgen pin, workspace lints, no SIMD; ratios only; one `provisional:` line per browser. (junior default)
- Post-round: test folder renamed to `tests/` to match X12; no changeset needed (bench is private). (repo)

### Round 2
- READY. Assumptions written into the body: random-walk step `uniform() - 0.5`, histogram drawn before line data, before/after `pnpm build:wasm` size comparison, 1e-3 in output pixels. Others confirmed (`bench.wasm` is buildWasm's wasm-opt output; Firefox/Safari on `vite preview` localhost). (author)
