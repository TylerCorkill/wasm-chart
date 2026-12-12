---
id: WART-6
title: "Spike: Binaryen trimming of wasm-bindgen output"
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-6
depends-on: [WART-4, WART-10]
---

## Why
Per-app trimming (apps ship only the charts they import) relies on deleting unused per-chart exports such as `histogram_build` from the wasm-bindgen output with Binaryen, while the generated JS glue keeps working. If the glue cannot tolerate a removed export, M4 needs custom glue generation, a large change, so this must be proven before the chart API is fixed (WART-28). Solved when a script in CI shows one dummy chart export removed, its code gone, and the other export still callable through the unmodified glue; and the constraints are written down.

## Scope
**In scope**
- Spike crate `spikes/trim/` (workspace member `wasmchart-spike-trim`, `crate-type = ["cdylib"]`, `publish = false`; add `"spikes/*"` to workspace `members`). It is not part of either package.
- Two exports that mimic the planned chart pattern:
  - `#[wasm_bindgen] pub fn dummy_a_build(h: &mut Handle, spec: JsValue) -> Result<(), JsError>`
  - `#[wasm_bindgen] pub fn dummy_b_build(h: &mut Handle, spec: JsValue) -> Result<(), JsError>`
  - `#[wasm_bindgen] pub struct Handle` with `#[wasm_bindgen(constructor)] new()` (so JS can call `new Handle()`) and `result(&self) -> f64`.
  - Each `*_build` reads a number from `spec` (`serde-wasm-bindgen`, field `n`) and runs its own distinct, non-trivial code (e.g. `dummy_a`: sum of a 4 KB const table indexed by `n`; `dummy_b`: a different 4 KB table and a sort), storing the result in `Handle`. Distinct code is what makes the size drop measurable.
- `spikes/trim/run.mjs` (root script `spike:trim`): build → trim → verify (Behaviour).
- `docs/spikes/trimming.md`: results and glue constraints.
- `spikes/trim/page/index.html` + `main.js`: a small committed page that loads the trimmed wasm through the unmodified glue and writes the `dummy_a_build` result into `<pre id="result">`; `spikes/trim/browser-check.mjs` opens it with headless Playwright Chromium and compares the result with the Node result. Details:
  - `import { chromium } from '@playwright/test'` (the root pin from WART-10; no separate `playwright` package), launched with `channel: 'chromium'`.
  - The script starts a Node `http.createServer` on port 0 that serves `spikes/trim/page/` at `/` and `spikes/trim/out/trimmed/` at `/trimmed/` (no Playwright `webServer`, so the root config is untouched, T1).
  - `main.js` does `import init, { Handle, dummy_a_build } from '/trimmed/spike_trim.js'` and `await init({ module_or_path: '/trimmed/spike_trim_bg.wasm' })`. It loads Run A's output only.
  - CI: add a `pnpm exec playwright install --with-deps chromium` step immediately before the `pnpm spike:trim` step in WART-10's `build` job.
- The crate passes `cargo clippy -p wasmchart-spike-trim --all-targets -- -D warnings` natively; no changes to workspace lint settings.
- CI: if `.github/workflows/ci.yml` exists, check that WART-10's conditional `pnpm spike:trim` step is there and add it only if missing; otherwise just note it in the PR. Only when trimming works: `spike:trim` exits 0 only on success, and a failing step is never merged into CI.

**Out of scope**
- The real trim package (WART-43) and bundler plugins (WART-44–46); content hashing of output.
- Detecting which exports an app uses (plugins' job).
- Changing `wasmchart-wasm` or the published packages.

## Behaviour
`spikes/trim/run.mjs`:
1. Build the crate with `import { buildWasm } from '../../scripts/build-wasm.mjs'` (WART-4): `buildWasm({ crate: 'wasmchart-spike-trim', features: [], outDir: <repo>/spikes/trim/out/full, outName: 'spike_trim' })`. No copied build steps. `spikes/trim/out/` is gitignored. Do not touch `wasmchart-wasm` or add `[workspace.dependencies]`: the spike manifest pins `wasm-bindgen = "=<exact version used by wasmchart-wasm>"` itself, adds `serde-wasm-bindgen` and `serde` at their latest stable versions (C4), and has `[lints] workspace = true`. It uses the workspace release profile and the root `binaryen` pin from WART-4.
2. List exports of the full wasm (`WebAssembly.Module.exports`).
3. Trim with `wasm-metadce` from the `binaryen` npm package. **Run A (the WART-43 rule, the one that must pass):** root every export of the full module except the removed `*_build` export (`dummy_b_build`). **Run B (for comparison):** root an explicit list: `dummy_a_build`, the `Handle` exports (`handle_new`, `handle_result`, `__wbg_handle_free`), every export starting `__wbindgen_` or `__wbg_`, and `memory`. Record in the doc any difference between A and B (exports kept, sizes, behaviour). The checks in step 4 run on both; Run B's results are printed (including FAIL lines) and recorded but never change the exit code; Run A's checks plus the browser check decide it. Metadce graph for Run A: every export is a node with `root: true` except `dummy_b_build` (a plain node, no `root`); every import is a node with `root: true` and empty `reaches`. Then `wasm-opt -Os` on the result. Write `spikes/trim/out/trimmed/<name>_bg.wasm` next to an unmodified copy of the glue.
4. Verify, in Node:
   - `dummy_b_build` is absent from the trimmed module's exports; `dummy_a_build` present.
   - Trimmed gzipped size < full gzipped size; print both and the difference. Only `<` is asserted. The 4 KB const tables will likely stay in the data segment (metadce removes code, not data bytes); keep the design and record in the doc that data segments are not shrunk.
   - Load the **unmodified** glue with `initSync({ module: trimmedBytes })`; `new Handle()`, `dummy_a_build(h, { n: 3 })`, `h.result()` equals the value from the full build.
   - Calling the glue's `dummy_b_build` throws a `TypeError` (assert only the type, since the text differs between Node versions; record the text seen in the doc).
5. Exit non-zero if any check fails, printing which.

If `wasm-metadce` is not shipped by the `binaryen` npm package, use binaryen.js instead: `module.removeExport('dummy_b_build')` then `module.runPasses(['remove-unused-module-elements'])`. Record which route was used.

Browser check: `spikes/trim/browser-check.mjs` (run by `spike:trim` after the Node checks) loads the committed page in headless Playwright Chromium; it passes when the page shows the same `dummy_a_build` result as Node. Record the Chromium version in the doc.

**docs/spikes/trimming.md** must answer: which exports must always be rooted (the `__wbindgen_*`/`__wbg_*` list observed), whether `__wbindgen_start` or an externref table init exists and must be kept, whether the glue references removed exports at load time (it must not), what happens when a removed export is called, the size numbers, the Binaryen version, and a recommendation for WART-43 (route, root list, flags). If the glue does **not** tolerate removal, the doc states exactly what breaks.

- A browser-check failure while the Node checks pass counts as a negative trimming result only if the cause is the trimmed wasm or the glue. A Chromium launch failure is an environment problem to fix, not a result.
- The doc also records Node (from `.nvmrc`), the Binaryen pin, and the wasm-bindgen and rustc versions printed by the script.
- Before opening the PR, run `cargo clippy --workspace --all-targets -- -D warnings` and `cargo test --workspace` locally with the new `spikes/*` member; no `#[cfg(target_arch)]` gating unless needed.

## API
None.

## Acceptance criteria
- [ ] `pnpm spike:trim` exits 0 locally and in CI.
- [ ] Its output shows `dummy_b_build` absent and `dummy_a_build` present in the trimmed module.
- [ ] Its output shows trimmed gzip size < full gzip size.
- [ ] The kept export returns the same result through the unmodified glue as through the full build.
- [ ] `docs/spikes/trimming.md` exists and answers every question listed above.
- [ ] The browser check passes (headless Chromium shows the same result as Node).
- [ ] `cargo clippy -p wasmchart-spike-trim --all-targets -- -D warnings` passes.
- [ ] The doc records the Run A vs Run B differences.
(If trimming fails, these criteria are replaced by the negative-result path in Definition of done.)

## Testing
The script is the test: Node checks plus the headless Playwright Chromium page check.

## Definition of done
- [ ] Acceptance criteria met; CI runs `pnpm spike:trim` (or the PR states it is pending WART-10).
- [ ] If trimming does not work, that is still a finished spike: the doc is the deliverable. Merge the doc (and the crate/scripts) **without** adding the failing `spike:trim` step to CI, close WART-6 as Done, and add a Linear comment on WART-6, WART-28 and WART-43 saying they need re-grooming because of the result.
- [ ] PR opened from the branch Linear names for this issue (`gitBranchName`) and squash-merged once all required checks are green; no PR waits for the owner (D16).

## Decisions
- Q: Is trimming in the MVP, and only via bundler plugins plus `wasmchart trim` for Turbopack? → A: Yes; a general standalone trim command is declined. (repo: docs/decisions.md D13)
- Q: Rust crates published? → A: No; the spike crate is private. (repo: docs/decisions.md D2)
- Q: How is the browser check done? → A: A committed small page run with headless Playwright Chromium; pass = same result as in Node; recorded in the doc. (author)
- Q: What if trimming fails? → A: The doc is the deliverable; close as Done; Linear comments on WART-6/28/43 that they need re-grooming; never merge a failing CI step (`spike:trim` exits 0 only when trimming works). (author)
- Q: Which exports are roots? → A: Everything except the removed `*_build` export (the WART-43 rule); a second run with the explicit list for comparison; record the differences. (author)
- Q: Lint rules for the spike crate? → A: Clippy-clean natively; no workspace lint changes. (author)
- Q: Copy or reuse the build steps? → A: Import `buildWasm` from `scripts/build-wasm.mjs`. (author)
- Q: Versions and Cargo settings? → A: Workspace dependencies, the same release profile, the root `binaryen` pin. (junior default)
- Q: Data-segment tables and the size drop? → A: Keep the design, assert only `<`, document that data segments don't shrink. (junior default)
- Q: Out-name, constructor, ignore? → A: `spike_trim`, `#[wasm_bindgen(constructor)]`, gitignore `spikes/trim/out/`. (junior default)
- Q: CI wiring? → A: If the workflow exists, check for the step and add it only if missing; else note it in the PR. (junior default)
- Q: Exact error text for a removed export? → A: Assert only `TypeError`; record the text. (junior default)
- Q: Round 1 assumptions (root `binaryen`, gzip level 9, metadce graph lists every export, `spike:trim` is a root script and `spikes/trim` is not a pnpm package, same wasm-opt flags, D16 merge)? → A: Correct as stated. (author)
- Q: Where do Playwright and Chromium come from? → A: Root `@playwright/test` from WART-10 (now a dependency), `channel: 'chromium'`, and a `playwright install --with-deps chromium` step before `spike:trim` in the `build` job. (author)
- Q: How is the page served and loaded? → A: A Node http server on port 0 inside `browser-check.mjs` (`/` → page, `/trimmed/` → Run A output); `init({ module_or_path })` in `main.js`. (junior default)
- Q: `[workspace.dependencies]` doesn't exist; how to pin? → A: Don't touch `wasmchart-wasm`; pin the same exact wasm-bindgen in the spike manifest; latest `serde-wasm-bindgen`/`serde`; workspace lints. (author; junior default)
- Q: Run B affecting the exit code? → A: Never; printed and recorded only. (junior default)
- Q: Browser-only failure? → A: Negative result only if caused by the wasm/glue; launch failures get fixed. (junior default)
- Q: Metadce graph for imports? → A: Imports are root nodes with empty `reaches`. (junior default)
- Q: New workspace member and CI's `rust` job? → A: Run clippy and tests locally before the PR. (junior default)
- Q: Versions recorded? → A: Node (`.nvmrc`), Binaryen, wasm-bindgen, rustc. (junior default)
- Q: Round 2 assumptions (`spike:trim` runs the browser check after Node; sizes compare buildWasm output vs trimmed+wasm-opt; out/ ignored, page/ committed; `docs/spikes/` created; export names confirmed from the build)? → A: Correct. (author)
- Q: Who merges, and how? → A: The implementer opens a PR from the Linear branch and squash-merges it on green; the owner may review after merge. (repo: docs/decisions.md D16)
- Q: What if CI (WART-10) has not merged yet? → A: Then there are no required checks; squash-merge once the acceptance criteria pass locally and say so in the PR. (author)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (repo: docs/decisions.md D12)

## Notes
- Plan: "Chart trimming → How the trimming works" and "Extension point" (per-chart `*_build` exports, `Handle::build::<K>()`).
- Binaryen `wasm-metadce` graph format: an array of `{ "name", "export"?, "import"?, "root"?, "reaches"? }` nodes.

## Grooming log

### Round 1
- B1 browser check → committed page, headless Playwright Chromium, pass = same as Node. (author)
- B2 negative result → doc is the deliverable; close Done; Linear comments on WART-6/28/43; no failing CI step merged; "told the owner" wording removed. (author)
- B3 roots → all exports except the removed `_build`; second explicit-list run; differences recorded. (author)
- B4 lints → clippy-clean natively, no workspace changes. (author)
- C1 versions/settings → workspace deps, release profile, root binaryen. (junior default)
- C2 data segment → keep design, assert `<`, document. (junior default)
- C4 naming → `spike_trim`, constructor attribute, gitignore out/. (junior default)
- C5 CI wiring → add step only if missing. (junior default)
- C6 error text → assert `TypeError` only. (junior default)
- C3 build reuse → import `buildWasm`. (author)

### Round 2
- B1 Playwright source → root `@playwright/test`, WART-10 added to depends-on, install step in `build`, `channel: 'chromium'`. (author)
- B2 serving the page → Node http server, Run A output. (junior default)
- B3 dependency pins → same exact wasm-bindgen in spike manifest; wasmchart-wasm untouched. (author, junior default)
- C1 Run B exit code → never affects it. (junior default)
- C2 browser-only failure → as guessed. (junior default)
- C3 metadce imports → root nodes. (junior default)
- C4 workspace checks → run locally. (junior default)
- C5 versions in doc → as guessed. (junior default)
- Assumptions → confirmed. (author)

### Round 3

READY. No questions; assumptions consistent with the ticket.
