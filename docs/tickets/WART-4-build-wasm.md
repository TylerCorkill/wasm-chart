---
id: WART-4
title: Build canvas.wasm and gpu.wasm from one crate
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-4
depends-on: [WART-2, WART-3]
---

## Why
Each npm package ships its own `.wasm` built from the same boundary crate, `wasmchart-wasm`, with a different renderer feature (`canvas` or `gpu`). This ticket makes one command produce `canvas.wasm` and `gpu.wasm` plus their wasm-bindgen JS glue, optimise them with wasm-opt, place them where each package's build picks them up, and print their gzipped sizes. Every later ticket that touches Rust relies on this pipeline; the size numbers feed the budgets (WART-7, WART-10, WART-52).

## Scope
**In scope**
- `scripts/build-wasm.mjs` (Node, no extra deps beyond those below), run as root script `pnpm build:wasm`. It is also a **module** reused by WART-1 and WART-6:
  ```js
  export async function buildWasm({ crate, features, outDir, outName, rustflags }) // → { wasmPath, gluePath, raw, gzip }
  ```
  `crate` = cargo package name; `features` = array of feature names; `outDir` = absolute output dir; `outName` = file stem (`canvas` → `canvas.js`, `canvas.wasm`); optional `rustflags` string added to `RUSTFLAGS` for that build only (WART-7 uses it for `--cfg=web_sys_unstable_apis` on gpu). It runs steps 1–4 below for one build. The script's own main (both packages, size table, `reports/wasm-sizes.json`) runs only when the file is executed directly (`import.meta.url === pathToFileURL(process.argv[1]).href`), never on import.
- Root `package.json`: `build:wasm` script; `build` becomes `pnpm build:wasm && pnpm --filter "./packages/*" -r build`; devDependency `binaryen` (npm, latest pinned exactly, C4); the script runs its `wasm-opt` bin (`pnpm exec wasm-opt`). If that package ships no usable `wasm-opt` bin, use the simplest working alternative (e.g. binaryen.js's optimize API) and note it in the PR (D12).
- A placeholder export in `crates/wasmchart-wasm/src/lib.rs`: `#[wasm_bindgen] pub fn version() -> String` returning `wasmchart_core::VERSION`, so each build has one real export.
- Output layout and the copy into each package's `dist/` (see Behaviour).
- `.gitignore`: `packages/*/wasm/`, `reports/`.
- A changeset (`minor`) naming `@wasmchart/canvas` and `@wasmchart/gpu`, since both packages' `dist/` gain a `.wasm` file (X12).
- `wasm-bindgen-cli` installation documented in the root `README.md` "Building" section (create the section if missing; two to five lines).

**Out of scope**
- Loading the wasm in JS (WART-5); the generated glue is only produced here.
- wgpu itself (WART-7): `gpu.wasm` here contains only the placeholder export.
- Trimming unused exports (WART-6, WART-43).
- Size budgets or failing on size (WART-52); this ticket only prints and records sizes.
- CI wiring (WART-10).

## Behaviour
For each `(pkg, feature)` in `[('canvas','canvas'), ('gpu','gpu')]`, `scripts/build-wasm.mjs`:
1. `cargo build -p wasmchart-wasm --release --target wasm32-unknown-unknown --no-default-features --features <feature>`. Run the two builds one after the other; after each, copy `target/wasm32-unknown-unknown/release/wasmchart_wasm.wasm` aside to `target/wasm-build/<pkg>.wasm` (both builds write the same file name). Paths are resolved from the repo root, found via `import.meta.url` of the script (not the current directory). `packages/<pkg>/wasm/` is deleted and recreated on every run.
2. `wasm-bindgen <that file> --target web --omit-default-module-path --out-name <pkg> --out-dir packages/<pkg>/wasm/`. This produces `<pkg>.js`, `<pkg>.d.ts`, `<pkg>_bg.wasm`, `<pkg>_bg.wasm.d.ts`. `--omit-default-module-path` removes the glue's built-in `new URL('<pkg>_bg.wasm', import.meta.url)` so bundlers never look for that file; the loader (WART-5) always passes the wasm explicitly.
3. Exactly `-Os` plus the flags listed: `wasm-opt -Os <features> packages/<pkg>/wasm/<pkg>_bg.wasm -o packages/<pkg>/wasm/<pkg>.wasm`, then delete `<pkg>_bg.wasm`. `<features>` = `--enable-bulk-memory --enable-mutable-globals --enable-nontrapping-float-to-int --enable-sign-ext --enable-reference-types --enable-multivalue` (what current Rust emits by default for `wasm32-unknown-unknown`). If wasm-opt reports a validation error naming another feature, add that one feature flag (all browsers in D5 support the features Rust enables by default).
4. Compute raw and gzipped size (Node `zlib.gzipSync`, level 9) of `<pkg>.wasm`.

Then it prints a table to stdout:
```
package  raw bytes  gzip bytes
canvas   ...        ...
gpu      ...        ...
```
and writes `reports/wasm-sizes.json`: `{ "canvas": { "raw": n, "gzip": n }, "gpu": { "raw": n, "gzip": n }, "rustc": "<full trimmed output of rustc --version>", "wasmBindgen": "<bare version, e.g. 0.2.100>" }`.

**Version check**: before step 2 the script compares `wasm-bindgen --version` with the `wasm-bindgen` version in `Cargo.lock`; on mismatch it exits non-zero with `wasm-bindgen-cli <x> does not match crate <y>; run: cargo install wasm-bindgen-cli --version <y> --locked`.

**Copy into dist**: each package's tsup config gets an `onSuccess` step (or a `postbuild` script) that copies `wasm/<pkg>.wasm` to `dist/<pkg>.wasm`. Use tsup's `onSuccess` function, which throws `Error('run pnpm build:wasm first')` if `wasm/<pkg>.wasm` is missing (the package build then fails). The glue `wasm/<pkg>.js` is not used yet; WART-5 imports it from `src/` so tsup bundles it.

Any failing step exits non-zero with the failing command printed.

**`buildWasm` details (round 2, X14)**
- The cargo output file is `<crate with - replaced by _>.wasm`. `--no-default-features` is always passed; an empty `features` array omits `--features`; several features are joined with commas.
- Every `buildWasm` call does the wasm-bindgen version check (before bindgen), then deletes and recreates `outDir`, and copies the cargo output aside to `target/wasm-build/<outName>.wasm`. Only the size table and `reports/wasm-sizes.json` live in the direct-run main.
- `buildWasm` never calls `process.exit`: on failure it throws an `Error` whose message contains the failing command and its stderr (including the mismatch message). The direct-run main catches it, prints it and sets `process.exitCode = 1`.
- If `wasm-bindgen` is not installed (ENOENT): `wasm-bindgen-cli not found; run: cargo install wasm-bindgen-cli --version <y> --locked`, with `<y>` from `Cargo.lock`.
- `rustflags` is appended to any existing `RUSTFLAGS` (`` `${process.env.RUSTFLAGS ?? ''} ${rustflags}`.trim() ``), for the cargo child process only.
- The wasm copy into `dist/` is one `onSuccess` inside `makeConfig(pkg)` in the root `tsup.config.base.ts` (per-package configs stay one line), throwing `Error('run pnpm build:wasm first')` if `wasm/<pkg>.wasm` is missing. Verify once by hand that this makes `pnpm build` fail (delete `wasm/`, run `pnpm build`). If tsup swallows the error, switch to a `postbuild` script `node ../../scripts/copy-wasm.mjs <pkg>` that exits non-zero, and note it in the PR (D12).

## API
None public. New file in each published package: `dist/canvas.wasm` / `dist/gpu.wasm`, already listed in `exports` by WART-3 (`./canvas.wasm`, `./gpu.wasm`).

## Acceptance criteria
- [ ] From a clean clone with the pinned toolchain and matching `wasm-bindgen-cli`, `pnpm build` exits 0 and produces `packages/canvas/dist/canvas.wasm` and `packages/gpu/dist/gpu.wasm`.
- [ ] `pnpm build:wasm` prints the size table with both rows and writes `reports/wasm-sizes.json` matching the schema above.
- [ ] `packages/canvas/wasm/canvas.js` contains `export function version(` and does not contain `import.meta.url`; same for gpu.
- [ ] Vitest tests `packages/canvas/tests/wasm-build.test.ts` and `packages/gpu/tests/wasm-build.test.ts` instantiate `dist/canvas.wasm` via the glue's `initSync({ module: fs.readFileSync(...) })` in Node and `version()` returns `"0.0.0"`; same for gpu.
- [ ] With `wasm-bindgen-cli` at a different version, `pnpm build:wasm` exits non-zero with the mismatch message (checked by hand once; the output is pasted in the PR).
- [ ] `node -e "import('./scripts/build-wasm.mjs')"` builds nothing and prints nothing (main runs only when executed directly).
- [ ] `Cargo.lock` changes are committed (C3).
- [ ] `scripts/check-dist.mjs` (WART-3) is extended to assert `dist/<pkg>.wasm` exists (existence only), and passes.

## Testing
Vitest in Node for the instantiate test (`packages/<pkg>/tests/wasm-build.test.ts`). Commands above for the rest. No browser test here.

The artifact tests read built files; if a file is missing they fail with `run pnpm build first` (not a skip). In CI (WART-10) the build step runs before `pnpm test`.

## Definition of done
- [ ] Acceptance criteria pass locally (CI arrives in WART-10).
- [ ] PR description pastes the size table.
- [ ] README "Building" section lists: Rust toolchain via `rust-toolchain.toml`, `cargo install wasm-bindgen-cli --version <pinned> --locked`, `pnpm install`, `pnpm build`.
- [ ] PR opened from the branch Linear names for this issue (`gitBranchName`) and squash-merged once all required checks are green; no PR waits for the owner (D16).

## Decisions
- Q: Two packages built from one crate? → A: Yes, `wasmchart-wasm` with feature `canvas` or `gpu`; crates private. (repo: docs/decisions.md D2)
- Q: Which browsers must the wasm run in? → A: Last two stable Chrome, Edge, Firefox, Safari incl. iOS. (repo: docs/decisions.md D5)
- Q: Is there a gpu.wasm size limit to enforce? → A: Not yet; WART-7 measures and the owner sets it. (repo: docs/decisions.md D11)
- Q: Where does `wasm-opt` come from? → A: The `wasm-opt` bin of the npm `binaryen` devDependency, pinned latest (C4); if there is no bin, the simplest working alternative, noted (D12). (author; repo: docs/decisions.md C4, D12)
- Q: Commit `Cargo.lock`? → A: Yes. (repo: docs/decisions.md C3)
- Q: What do the artifact tests do without a build? → A: Fail with "run pnpm build first"; CI builds before testing. (author)
- Q: Where are the instantiate tests? → A: `packages/{canvas,gpu}/tests/wasm-build.test.ts`. (author)
- Q: Should other tickets copy the build steps? → A: No; `build-wasm.mjs` exports `buildWasm({ crate, features, outDir, outName, rustflags? })`, main only when run directly; WART-1 and WART-6 import it. (author)
- Q: JSON fields `rustc` and `wasmBindgen`? → A: Full trimmed `rustc --version`; bare wasm-bindgen version. (author)
- Q: How does the package build react to a missing wasm? → A: tsup `onSuccess` throws. (author)
- Q: Paths and temp copies? → A: Repo root from `import.meta.url`; aside copies in `target/wasm-build/`. (author)
- Q: Stale output and wasm-opt flags? → A: Recreate `wasm/` each run; exactly `-Os` plus the listed flags. (author)
- Q: How is the version-mismatch check verified? → A: By hand once, output in the PR. (author)
- Q: What does check-dist check for the wasm? → A: Existence only. (author)
- Q: Changeset and test paths? → A: One `minor` changeset for both packages; unit tests in `packages/*/tests/`. (repo: docs/decisions.md X12)
- Q: Where does `onSuccess` go? → A: Once in `makeConfig(pkg)`; no postbuild unless tsup swallows the throw. (junior default)
- Q: Does an `onSuccess` throw fail the build? → A: Verify by hand; if not, use a `postbuild` copy script and note it. (junior default)
- Q: How does `buildWasm` report failure? → A: Throws; only main prints and sets the exit code. (junior default)
- Q: Generic crate/feature handling? → A: Crate name with `_`, always `--no-default-features`, comma-joined features, none → no flag. (junior default)
- Q: Version check and `outDir` wipe per call? → A: Yes, per call; aside copy named by `outName`. (junior default)
- Q: Message when wasm-bindgen is missing? → A: The install hint with the `Cargo.lock` version. (junior default)
- Q: `rustflags` with existing `RUSTFLAGS`? → A: Appended, child process only. (junior default)
- Q: Round 2 assumptions (version parsing, cwd at repo root, `pnpm exec wasm-opt`, JSON format, test paths, `canvas.test` glue name, CLI not installed by the script, README version, changeset text, pins unchanged)? → A: Correct. (author)
- Q: Who merges, and how? → A: The implementer opens a PR from the Linear branch and squash-merges it on green; the owner may review after merge. (repo: docs/decisions.md D16)
- Q: What if CI (WART-10) has not merged yet? → A: Then there are no required checks; squash-merge once the acceptance criteria pass locally and say so in the PR. (author)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (repo: docs/decisions.md D12)

## Notes
- Release profile (`opt-level = "s"`, fat LTO, 1 codegen unit) is set in WART-2.
- Plan: "Workspace" (boundary crate built twice) and "Quality budgets" sections.

## Grooming log

### Round 1
- B1 wasm-opt source → npm `binaryen` bin, pinned; else simplest alternative (D12). (author)
- B2 Cargo.lock → committed. (repo C3)
- B3 tests without build → fail with message; CI builds first. (author)
- B4 instantiate test location → `packages/{canvas,gpu}/tests/wasm-build.test.ts`. (author)
- C1 reuse of build steps → overridden: export `buildWasm` for WART-1/WART-6. (author)
- C2–C7 → junior's guesses, written into Behaviour/AC: full trimmed `rustc --version` and bare wasm-bindgen version; tsup `onSuccess` throws; repo root from `import.meta.url`, aside copies in `target/wasm-build/`; recreate `wasm/` each run with exactly `-Os` + listed flags; mismatch check by hand once, output in PR; check-dist existence only. (junior default)
- Post-round: X12 (changeset, `tests/` paths). (repo)

### Round 2
- C1 onSuccess location → in `makeConfig(pkg)`. (junior default)
- C2 throw fails build? → verify; postbuild fallback. (junior default)
- C3 buildWasm errors → throw; main sets exit code. (junior default)
- C4 generic inputs → `_` filename, `--no-default-features`, comma features. (junior default)
- C5 per-call check and wipe → yes. (junior default)
- C6 missing CLI message → install hint. (junior default)
- C7 RUSTFLAGS → append. (junior default)
- Assumptions → confirmed. (author)

### Round 3

READY. No questions; assumptions consistent with the ticket.
