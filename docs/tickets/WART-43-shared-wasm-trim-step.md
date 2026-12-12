---
id: WART-43
title: Build the shared wasm trim step (private package)
status: ready
groomed: 2026-12-11, 4 rounds
tracker: https://linear.app/theboiler/issue/WART-43
depends-on: [WART-3, WART-4, WART-5, WART-6, WART-10, WART-27, WART-28, WART-30, WART-34]
---

## Why
Every app ships every chart's code in the `.wasm` unless something removes the unused ones. Three bundler plugins and one CLI need the same removal step; writing it four times would drift. Done when one private package, given a wasm file and the charts in use, returns a smaller, working, content-hashed file.

**Start condition:** WART-6 must be merged. `docs/spikes/trimming.md` (WART-6) overrides this ticket wherever they differ (root list, Binaryen route, extra `wasm-opt` pass and flags). The size-measurement method below is defined here, not by the spike. If the spike recorded that the glue cannot tolerate removed exports, an acceptance criterion cannot be met: block per D12.

## Scope
**In scope**
- `packages/trim` (new, `"private": true`, name `@wasmchart/trim`), built with tsup to ESM + `.d.ts` in `dist/`, Node version from WART-3.
- Functions `trimWasm`, `findUsedCharts`, `listExports`, `hashedFileName`, class `TrimError` (see API).
- CLI `packages/trim/bin/assert-exports.mjs` (imports from `dist/`; the package's `pretest` and CI build it first; needs no `binaryen`).
- Size-measurement method (shared with WART-52), in `packages/trim/scripts/`:
  - `build-unstripped.mjs`: after `pnpm build:wasm` (which leaves the cargo output at `target/wasm-build/canvas.wasm`, WART-4), runs the pinned wasm-bindgen CLI (WART-4's pin) `wasm-bindgen target/wasm-build/canvas.wasm --target web --out-dir target/wasm-build/unstripped --out-name canvas` with **no** wasm-opt, giving `target/wasm-build/unstripped/canvas_bg.wasm` with names kept. Fails with "run pnpm build:wasm first" if the input is missing.
  - `measure-trim.mjs`: exports `measureTrimmedLine(file): Promise<{ fullRaw, trimmedLine, histogramRetained }>` (method under Behaviour) and, run directly, merges keys into `.budgets/measurements.json`.
- `binaryen` as an exact-pinned `dependency`, the same version as WART-4's root devDependency. Consumers (WART-44–47) depend on `@wasmchart/trim` via `workspace:*` as a devDependency and bundle it with tsup (`noExternal`); `binaryen` is a runtime `dependency` of each consumer at the same pin.
- `packages/trim/README.md`: the marker contract (X4), the API, and the size-measurement method.
- `docs/adding-a-chart.md` (new): the per-chart recipe from the plan ("After the MVP · Recipe for each new chart"), noting that `defineChart` adds the marker automatically and the module must stay side-effect free (X4).
- twiggy pinned exactly (latest stable on the day work starts, C4), installed in CI with `cargo install twiggy --version <pin> --locked`, as a step in the WART-10 job that runs `pnpm -r test`, with `~/.cargo/bin` cached under a key containing the pin. (junior default, round 2)

**Out of scope**
- The marker itself: WART-28's `defineChart` puts `marker: 'wasmchart:chart:<type>'` on the frozen chart object, and chart modules are side-effect free with `/*#__PURE__*/` on the call (X4). Nothing in `define-chart.ts` changes here.
- The plugins and CLI (WART-44, 45, 46, 47); a general trim command (D13).
- Trimming renderer code.

## Behaviour
- **Chart exports**: every export matching `/^([a-z0-9_]+)_build$/`; the capture is the chart name, equal to the chart's `type` (X4). Any extra `_build` export present only in test builds counts like any other; release files are what the plugins trim. All other exports are always kept.
- **`trimWasm({ wasm, keepCharts })`**:
  - `keepCharts` is a set: order and duplicates don't matter; case-sensitive.
  - Unknown names (no `<name>_build` export in the file) are **silently ignored**: `trimWasm` intersects `keepCharts` with the chart names from `listExports` itself. No throw, no warning; consumers pass `findUsedCharts` output straight in (false positives such as marker text in a third-party bundle are harmless). (author, round 2)
  - `keepCharts` empty after that intersection → input returned unchanged (same `Uint8Array` reference), `removed: []`, `reason: 'no-charts-detected'` (never break an app).
  - `keepCharts` covers every chart → input unchanged (same reference), `removed: []`, `reason: 'nothing-to-remove'`.
  - Otherwise run the route `docs/spikes/trimming.md` records (metadce rooted on every kept export; plus any `wasm-opt` pass it records, with WART-4's flags), then `WebAssembly.validate` the output; invalid → `TrimError`. `removed` = the removed `_build` export names, sorted.
  - **How Binaryen runs** (packaging-safe, since consumers bundle this code with tsup `noExternal`): if the spike records an in-process binaryen.js route, use it. If it records the CLI route, resolve the bin with `createRequire(import.meta.url).resolve('binaryen/bin/<tool>')` (so a bundled copy finds the consumer's own `binaryen` dependency), run it with `child_process.execFile(process.execPath, [binPath, …])` (no shell, so Windows paths work), using a per-call temp dir from `fs.mkdtemp(path.join(os.tmpdir(), 'wasmchart-trim-'))` that is always removed in `finally`. (junior default, round 2)
  - **Concurrency**: safe for parallel calls (several bundler builds, webpack multi-compiler): each call has its own temp dir and no module-level mutable state. (junior default, round 2)
  - `opts.optimize` (default `true`): `false` skips any extra `wasm-opt` pass and runs metadce only. Used only by the size measurement, so all three numbers come from the same unstripped build.
  - Deterministic: same input + same set → same bytes and hash.
  - `hash` = first 8 hex chars of sha256 of the **output** bytes (input when unchanged).
- **`findUsedCharts(sources)`**: `sources` are file contents; returns sorted unique names from `/wasmchart:chart:([a-z0-9_]+)/g`. False positives (marker text elsewhere) are accepted: they only keep extra code.
- **`listExports(wasm)`**: all export names in module order.
- **`hashedFileName(base, wasm)`**: `base` without extension → `<base>-<hash>.wasm` (e.g. `canvas-1a2b3c4d.wasm`). Pure. The hash comes from `wasm` only; `base` is used as given, not checked.
- **Size measurement method** (WART-52 uses the same keys and method; author, round 2). All three numbers are measured on the **same unstripped (pre-wasm-opt) canvas build**, `target/wasm-build/unstripped/canvas_bg.wasm` from `build-unstripped.mjs`:
  1. `fullRaw` = byte length of that file.
  2. `trimmedLine` = byte length of `trimWasm({ wasm: <that file>, keepCharts: ['line'], optimize: false }).wasm`.
  3. `histogramRetained` = the `retained_size` field of the item in `twiggy dominators <that file> -f json` (the pinned twiggy) whose name is exactly `export "histogram_build"`, searched through the whole tree. No exact match → throw an error that lists the 5 closest item names (by edit distance). No other fallback. (junior default, round 3)
  4. Pass rule: `trimmedLine ≤ fullRaw − 0.9 × histogramRetained`, all raw bytes.
  The gzipped sizes of the release `dist/` files are only printed in the test log.
- **`TrimError`**: `name = 'TrimError'`, `cause?: unknown` = the original error, message = the original Binaryen message unchanged (or the texts above). Every failure inside `trimWasm` (Binaryen error, `fs` error, spawn failure, non-wasm input) is wrapped as a `TrimError` with `cause`; for a non-wasm input the message is `input is not a valid wasm module`. `listExports` on bytes that are not a wasm module throws `TrimError('input is not a valid wasm module')`. (junior default, round 2) Consumers check `err?.name === 'TrimError'` (not `instanceof`, since each consumer bundles its own copy).
- **`assert-exports.mjs <file.wasm> [--present a,b] [--absent c,d]`**: with no flags, prints the export list and exits 0. On success prints `ok` to stdout, exit 0. Any mismatch, unreadable or non-wasm file, or unknown flag → message on stderr, exit 1 (fail closed, C7). Both flags may be combined.

## API
```ts
export interface TrimResult { wasm: Uint8Array; removed: string[]; hash: string; reason?: 'no-charts-detected' | 'nothing-to-remove' }
export function trimWasm(opts: { wasm: Uint8Array; keepCharts: string[]; optimize?: boolean }): Promise<TrimResult>;
export function findUsedCharts(sources: string[]): string[];
export function listExports(wasm: Uint8Array): string[];
export function hashedFileName(base: string, wasm: Uint8Array): string;
export class TrimError extends Error { name: 'TrimError'; cause?: unknown }
```

## Acceptance criteria
- [ ] `pnpm --filter @wasmchart/trim test` passes (Vitest, timeout 120 s for Binaryen tests).
- [ ] For both `canvas.wasm` and `gpu.wasm` (WART-4 `dist/` files): `keepCharts: ['line']` gives a file whose `listExports` lacks `histogram_build` and has `line_build`; output passes `WebAssembly.validate`.
- [ ] Size (canvas only; gpu gets the export and validate checks only): with the method in Behaviour, `trimmedLine ≤ fullRaw − 0.9 × histogramRetained`. The test writes all three keys `canvas-wasm-trimmed-line` (= `trimmedLine`), `canvas-wasm-trimmed-line:full-raw` (= `fullRaw`) and `canvas-wasm-trimmed-line:histogram-retained` (= `histogramRetained`) into `.budgets/measurements.json` (merging with any existing keys), as WART-52's check requires. (author, round 3) Gzipped sizes of the release files printed in the test log. twiggy absent → the test fails when `process.env.CI` is set and skips locally with a message.
- [ ] Playwright (`chromium-webgl2` only, canvas; spec file `packages/conformance/tests/trim.spec.ts`): the spec's `beforeAll` trims the X15 test build `packages/conformance/wasm/canvas.test.wasm` with `keepCharts: ['line']` and writes it to the git-ignored `packages/conformance/wasm/trimmed/canvas.test.wasm`; the X15 fixture page (WART-56, existing `webServer` entry on port 4174; no new entry) loads it with `init({ wasm: <its URL> })`, paired with the matching `canvas.test.js` glue through the existing alias, so the X7 hook (`whenRendered()`) works. With only `line` registered, the line spec WART-30 commits (and its committed snapshot) renders and the canvas matches that snapshot via the WART-27 comparison; with `histogram` also registered, `createChart` with WART-34's histogram spec fails at build (the error from the missing export is logged via `console.error`, X3) and draws nothing.
- [ ] Trimming twice gives identical bytes and hash.
- [ ] `findUsedCharts` finds the markers in a fixture bundle built with esbuild `--minify` from a module calling WART-28's real `defineChart` for `line`, and finds none for a fixture importing but not using `histogram`.
- [ ] `keepCharts: []` and all-charts cases return the same reference with the reasons above; `keepCharts: ['line', 'nope']` gives the same bytes as `['line']`; `keepCharts: ['nope']` returns the input unchanged with `reason: 'no-charts-detected'`.
- [ ] `listExports` and `trimWasm` on non-wasm bytes throw `TrimError` with the message above.
- [ ] Two `trimWasm` calls run with `Promise.all` give the same bytes as sequential calls, and leave no `wasmchart-trim-*` dirs in `os.tmpdir()`.
- [ ] `assert-exports.mjs` cases: ok, mismatch, no flags, bad file, unknown flag (exit codes as above).

## Testing
Vitest in `packages/trim/tests/` (X12), reading `packages/canvas/dist/canvas.wasm` and `packages/gpu/dist/gpu.wasm` directly (CI builds them first); missing files fail with "run pnpm build first", as WART-4 does. The README and `docs/adding-a-chart.md` are checked by review only. Node version, tsup config style and the `binaryen` pin are copied exactly from WART-3 and WART-4. One Playwright spec in `packages/conformance/tests/` through the root config (T1). CI: the WART-10 workflow runs `pnpm -r test`; this ticket adds the twiggy install step to it.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] `packages/trim/README.md` and `docs/adding-a-chart.md` written
- [ ] No changeset (private package; X12); `@wasmchart/trim` listed in the changesets `ignore` list if WART-3 didn't already ignore private packages
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Public standalone trim command? → A: no (repo: docs/decisions.md D13)
- Q: Who adds the marker, and what is it? → A: WART-28's `defineChart`, `marker: 'wasmchart:chart:<type>'`, side-effect-free modules with `/*#__PURE__*/` (repo: docs/decisions.md X4)
- Q: Binaryen route, roots, extra `wasm-opt` pass? → A: whatever `docs/spikes/trimming.md` records; it overrides this ticket; WART-6 must be merged (author). The twiggy method is fixed in this ticket (round 2).
- Q: twiggy version? → A: latest stable, pinned exactly (repo: docs/decisions.md C4)
- Q: Where does the chart recipe go? → A: `docs/adding-a-chart.md`, not the plan HTML (author)
- Q: Changeset? → A: none; private package (repo: docs/decisions.md X12)
- Q: Fail-closed CLI? → A: yes (repo: docs/decisions.md C7)
- Q: What if no chart is detected? → A: keep everything (author)
- Q: Chart export pattern, return values, hash input, set semantics? → A: as in Behaviour (junior default)
- Q: Playwright check of the missing export? → A: register histogram and assert the build fails and draws nothing (junior default)
- Q: Packaging and binaryen pin? → A: tsup; exact pin matching WART-4; consumers bundle it (junior default)
- Q: `findUsedCharts` regex and false positives? → A: raw-text regex; false positives accepted (junior default)
- Q: Validation and error shape? → A: `WebAssembly.validate`; `TrimError` with `cause`, matched by `name` (junior default)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: What is "the histogram's twiggy share" and how is it measured? → A: full, trimmed-line and histogram-retained all on the same unstripped (pre-wasm-opt) canvas build; retained = `twiggy dominators` retained size of `histogram_build`; WART-52 uses the same keys and method (author, round 2)
- Q: Which glue/wasm pair in the Playwright test? → A: trimmed `canvas.test.wasm` with `canvas.test.js` on the X15 page; size and `listExports` checks stay on release `dist/` files (junior default, round 2)
- Q: What serves the trimmed file? → A: written by the spec's `beforeAll` into git-ignored `packages/conformance/wasm/trimmed/`, served by the existing 4174 fixture server (junior default, round 2)
- Q: Names with no `_build` export? → A: silently ignored; `trimWasm` intersects with `listExports` itself; no throw (author, round 2)
- Q: How does Binaryen run when bundled? → A: the spike's route; CLI via `createRequire` resolve, `execFile`, per-call `mkdtemp`, cleaned in `finally` (junior default, round 2)
- Q: Who writes the trimmed-line measurements? → A: this ticket's size test writes `canvas-wasm-trimmed-line`, `canvas-wasm-trimmed-line:full-raw` and `canvas-wasm-trimmed-line:histogram-retained` into `.budgets/measurements.json` (author, round 2; `:full-raw` added round 3)
- Q: gpu size and browser checks? → A: canvas only; gpu gets export and validate checks (junior default, round 2)
- Q: CI detection and twiggy install? → A: `process.env.CI`; install step in the `pnpm -r test` job, cached by pin (junior default, round 2)
- Q: Non-Binaryen failures and non-wasm input? → A: all wrapped as `TrimError` with `cause` (junior default, round 2)
- Q: Concurrent calls? → A: safe; unique temp dir per call (junior default, round 2)
- Q: Which measurement keys are written? → A: all three, including `:full-raw` = `fullRaw` (author, round 3)
- Q: How is the retained size read from twiggy? → A: exact name `export "histogram_build"`, `retained_size` field; no match → error with closest names (junior default, round 3)
- Q: Spec file and fixtures? → A: `packages/conformance/tests/trim.spec.ts`; WART-30's line spec and snapshot, WART-34's histogram spec (junior default, round 3)
- Q: Which Playwright projects? → A: `chromium-webgl2` only (junior default, round 3)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Spike finding (WART-55, `docs/spikes/turbopack-trim.md`, question 6): the literal `wasmchart:chart:<type>` does NOT survive in a Turbopack or esbuild minified bundle (or in `dist/index.js`): the marker is the template `` `wasmchart:chart:${t}` `` with `"line"` passed separately, so `findUsedCharts`' regex finds nothing. Needs re-grooming: scan for `.<type>_build` accesses, or change the X4 marker so the literal is in the bundle.
- Assumed: WART-6 is merged and `docs/spikes/trimming.md` exists (if its route differs, the spike wins); `canvas.test.wasm` comes from `pnpm build:wasm:test` locally and the `test-wasm` artifact in CI; twiggy pinned to the latest stable on the day work starts, binaryen copied from WART-4's root devDependency; `findUsedCharts` takes whole file contents as strings; gzip sizes use Node's zlib at default level and are only logged.
- Plan "Chart trimming · How the trimming works"; known risk: wasm-bindgen glue tolerating removed exports (WART-6).

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: who adds the marker → X4 (WART-28; WART-28 added to deps)
- B2: dependencies → T2
- B3: twiggy input and method → author: whatever `docs/spikes/trimming.md` records; twiggy pinned per C4
- B4: Binaryen pipeline → author: the WART-6 spike doc overrides this ticket; WART-6 must be merged
- B5: what counts as a chart export → junior default (X14)
- B6: return value semantics → junior default (X14)
- B7: Playwright criterion → junior default (X14)
- B8: `assert-exports.mjs` contract → junior default (X14); C7
- B9: build and packaging → junior default (X14)
- C1: `findUsedCharts` inputs and regex → junior default (X14)
- C2: canvas vs gpu handling → junior default (X14)
- C3: `hashedFileName` base → junior default (X14)
- C4: `TrimError` shape → junior default (X14)
- C5: runtime limits → junior default (X14)
- C6: where the chart recipe goes → author: `docs/adding-a-chart.md`
- C7: CI lane → junior default (X14)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: size method → author override: full, trimmed-line and histogram-retained all on the same unstripped (pre-wasm-opt) canvas build; retained = `twiggy dominators` retained size of `histogram_build`; written into Behaviour; WART-52 uses the same keys and method (WART-52 edited)
- B2: Playwright uses the trimmed `canvas.test.wasm` + `canvas.test.js` on the X15 page → junior default
- B3: `beforeAll` writes into git-ignored `packages/conformance/wasm/trimmed/`; existing 4174 server → junior default
- B4: unknown chart names silently ignored by `trimWasm` → author override (not the strict throw); WART-44–47 checked, none relied on the throw
- B5: Binaryen route via `createRequire`, `execFile`, per-call temp dir → junior default
- C1: size test writes `canvas-wasm-trimmed-line` and `canvas-wasm-trimmed-line:histogram-retained` → author override
- C2: size/browser checks canvas only → junior default
- C3: `process.env.CI`; twiggy install in the test job, cached → junior default
- C4: all failures wrapped as `TrimError` → junior default
- C5: concurrency-safe → junior default
- Assumptions made explicit: `hashedFileName` hashes `wasm` only; `cause?: unknown` in `.d.ts`; Vitest reads `dist/` files; docs checked by review; `assert-exports.mjs` comma-separated exact names; pins copied from WART-3/WART-4

### Round 3
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: write all three keys, including `:full-raw` = `fullRaw`; added to the AC → author
- C1: exact `export "histogram_build"` name, `retained_size`; no match → error with closest names → author (guess)
- C2: `trim.spec.ts`; WART-30's line spec/snapshot and WART-34's histogram spec → junior default
- C3: `chromium-webgl2` only → junior default
- Assumptions made explicit in Notes

### Round 4: READY
