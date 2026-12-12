---
id: WART-47
title: Build `wasmchart trim` for Next.js Turbopack builds
status: ready
groomed: 2026-12-11, 5 rounds
tracker: https://linear.app/theboiler/issue/WART-47
depends-on: [WART-3, WART-4, WART-5, WART-6, WART-10, WART-28, WART-30, WART-43, WART-55]
---

## Why
Next.js apps built with Turbopack can't use a bundler plugin to trim the wasm (no output-rewriting hook). Without a post-build step they ship every chart. Done when adding `"postbuild": "wasmchart trim .next"` makes a Turbopack build serve a trimmed, renamed wasm with no path that could serve a stale copy.

**Start condition:** WART-55 must be merged. `docs/spikes/turbopack-trim.md` decides the wasm locations, the hash-segment format, the globs to scan and rewrite, and any further excluded paths; it overrides this ticket where they differ. If the report says rewriting is unsafe, an acceptance criterion cannot be met: block per D12.

## Scope
**In scope**
- `packages/cli` (new, published `@wasmchart/cli`, bin `wasmchart`): tsup set up as in WART-3/WART-43 (no wait for WART-44), ESM, `engines.node` from WART-3, `publishConfig.access: "public"`. Bundles `@wasmchart/trim`; `binaryen` runtime dependency pinned to the same exact version as `@wasmchart/trim` (C4). Argument parsing with `node:util` `parseArgs` (no extra dependency).
- Command `wasmchart trim [dir]`.
- Fixture `packages/cli/tests/fixtures/next-turbopack-line-only` (workspace member: this PR adds `packages/cli/tests/fixtures/*` to `pnpm-workspace.yaml`; App Router; one client component, line only), built in a temp copy during tests; Next.js at the version WART-55 pinned. The app is a copy of WART-55's spike app: `@wasmchart/canvas` only (so only `canvas*.wasm` is discovered), default loader, `register(line)` and `createChart` in `useEffect` into a 640×400 `div` with WART-55's hard-coded 10-point line spec, default light theme, and `transpilePackages: ['@wasmchart/canvas']` only if the spike needed it. (junior default, round 3)
- **Temp copy** (author, round 3): `packages/cli/tests/prepare-turbopack.mjs` copies the fixture (without `.next` and `node_modules`) to the git-ignored `packages/cli/tests/.tmp/next-turbopack-line-only/`, symlinks its `node_modules` to the fixture's own `node_modules` (installed as a workspace member), then runs `next build --turbopack` and the built CLI (`wasmchart trim .next`) there. `.tmp` is outside the `packages/cli/tests/fixtures/*` workspace glob. The script is idempotent: it skips the work when `.tmp/next-turbopack-line-only/.next/.wasmchart-prepared` exists (written last). Vitest's `globalSetup` and the Playwright `webServer` command both call it, so whichever starts first builds and the other reuses. No staleness check: after changing the CLI or fixture locally, delete `packages/cli/tests/.tmp` to force a rebuild (stated in the script header and README); CI always starts clean. The copy keeps symlinks as links. (round 4: junior default)
- **Shared tree is read-only for tests** (junior default, round 4): the prepared `.tmp/next-turbopack-line-only/.next` is only read by Vitest and only served by Playwright. Every Vitest test that mutates `.next` or plants files (second run, corrupt wasm, read-only file) first copies the prepared `.next` to its own `fs.mkdtemp` directory.
- **Synthetic trees** (junior default, round 4): built per test in a temp dir by copying `packages/canvas/dist/canvas.wasm` and `packages/gpu/dist/gpu.wasm` to the locations WART-55 names, plus a minified JS chunk containing `wasmchart:chart:line`. To make only the second wasm's rewrite fail, a read-only text file references only the second wasm's name.
- **Playwright** (author, round 3): spec `packages/cli/tests/turbopack.spec.ts`, `chromium-webgl2` project only. Root-config `webServer` entry: `node packages/cli/tests/prepare-turbopack.mjs && pnpm --dir packages/cli/tests/.tmp/next-turbopack-line-only exec next start -p 3056`, port 3056 (3055 is WART-55's). The entry and the spec are enabled only when `process.env.WASMCHART_TURBOPACK === '1'` (the root config adds the `webServer` entry conditionally; the spec file is in `testIgnore` otherwise), so WART-10's `browser (…)` jobs do not run a Next build; the `cli-turbopack` job sets it. The draw check is WART-55's: poll `getImageData` over the whole canvas every 100 ms for up to 10 s until any pixel differs from `#ffffff`.
- License files copied from the root (X12); changesets fixed group (D7).
- CI: a `cli-turbopack` job in WART-10's `ci.yml` (Linux; wasm and `pnpm build` first, Playwright Chromium) that runs `pnpm --filter @wasmchart/cli test` and then `WASMCHART_TURBOPACK=1 pnpm exec playwright test --project chromium-webgl2 packages/cli`. It is made required by adding `cli-turbopack` to the list in WART-10's `scripts/protect-main.sh`, in WART-10's order: the checks report on the PR, then `protect-main.sh` is run, then the merge. No other branch-protection change; if GitHub refuses, follow WART-10's fallback (C5). (author, round 3)

**Out of scope**
- Any other CLI command (D13).
- Next.js webpack builds (WART-45) and the Next.js smoke apps (WART-50).
- `basePath`/`assetPrefix` tests (plain name replace covers them, untested); Windows.

## Behaviour
- `wasmchart trim [dir]`, `dir` defaults to `.next`. Missing dir, a path that is a file, or an unreadable dir → `wasmchart: <dir> not found` (`<dir>` exactly as typed, not resolved), exit 1 (before any change). (round 2: junior default; as-typed: round 3)
- **Streams** (junior default, round 3): errors (`not found`, `no wasm found`, `trimming skipped`, `restore failed`, usage on bad flags) go to stderr; summaries, `nothing to trim`, `would …` lines, `--verbose` lines, `--help` and `--version` go to stdout.
- **Paths:** every file under `dir` except `dir/cache/` (and any other path WART-55 marks as excluded) is in scope for rewriting and verification. Text files are recognised by extension (`.js .mjs .cjs .json .html .rsc .txt .map` and `.nft.json`); other files are only checked, never rewritten. (author: exclude `cache/`; rest junior default)
- Steps:
  1. **Discover** wasm files at the locations WART-55 names whose name starts with `canvas` or `gpu`. A candidate whose exports can't be read, or that has no `*_build` export, is a failure for that file (see failure rule). None found → `wasmchart: no wasm found in <dir>`, exit 0 (exit 1 with `--strict`).
  2. `findUsedCharts` over client JS chunks (globs from WART-55), union over all pages; the same set applies to every wasm file.
  3. `trimWasm` per file. Names with no `_build` export in that file are ignored by `trimWasm` (WART-43 round 2), so e.g. an already-trimmed `line` wasm in an app that also mentions `histogram` gives `nothing-to-remove`. If `reason: 'nothing-to-remove'` → `wasmchart: nothing to trim`; `'no-charts-detected'` → `wasmchart: nothing to trim (no charts detected, keeping all)`; exit 0 in both cases, even with `--strict`.
  4. Write the trimmed file next to the old one under a new name (old name with its hash segment replaced by the 8-hex `trimWasm` hash, format per WART-55; if the name has no hash segment, insert `-<8hex>` before `.wasm`, WART-55's fallback); delete the old file. If the new name equals the old name, it is treated as nothing to trim. If a file with the new name already exists, it is overwritten, and on restore its old bytes are put back (not deleted). (junior default, round 3)
  5. Replace the old file name with the new one in every in-scope text file.
  6. Verify no in-scope file still contains the old name.
- **Failure rule (one global transaction):** any failure in any step 1–6, for any wasm file (a step-1 candidate that can't be read, a `findUsedCharts` read error, a `TrimError` from `trimWasm`, a write, rename or verification failure), restores **all** files touched so far for every wasm file from an in-memory backup (old contents of every wasm and in-scope text file written, plus removal of any new wasm file written), prints `wasmchart: trimming skipped: <reason>` (for step 6: `old name still referenced in <file>`), and exits 0; with `--strict`, exits 1. A failure during the restore itself prints `wasmchart: restore failed: <reason>` and exits 1 regardless. (author: Atomic rule wins)
- Mixed results (junior default, round 4): with several wasm files, one line per file is printed after success: either its summary, or `wasmchart: nothing to trim` / `wasmchart: nothing to trim (no charts detected, keeping all)` (no file name). Exit 0.
- Several wasm files are trimmed independently inside that one transaction: a failure on any of them rolls all of them back. Summary lines are printed only after the whole run succeeded, one per wasm file. (junior default, round 2)
- Verification (step 6) scans every in-scope file, text or not.
- Idempotent: a second run prints `nothing to trim` and changes nothing.
- `--dry-run` with `--verbose` prints `  would rewrite <path>` and `  would write <new name> <bytes> B` lines; a failure during a dry run follows the normal failure rule (`trimming skipped`, exit 0, or 1 with `--strict`) with nothing to restore. (junior default, round 4)
- Flags: `--dry-run` (runs the full pipeline in memory, writes nothing, exit 0 unless a failure under `--strict`; prints `wasmchart: would trim canvas.wasm → <new name>` per file, then the normal summary line prefixed with `would`, e.g. `wasmchart: would trim canvas.wasm 412 KB → 301 KB (gzip 141 KB → 104 KB), removed histogram_build; would rewrite 7 files`), `--verbose` (after the summary: one line `  rewrote <path relative to dir>` per rewritten file, then one line `  <old name> <old bytes> B → <new name> <new bytes> B` per wasm file), `--strict`, `--help` (prints `Usage: wasmchart trim [dir] [--dry-run] [--verbose] [--strict]` and one line describing each flag), `--version` (from `package.json`). Unknown flags or extra positionals → usage on stderr, exit 1.
- Summary: `wasmchart: trimmed canvas.wasm 412 KB → 301 KB (gzip 141 KB → 104 KB), removed histogram_build; rewrote 7 files` — KB = 1024 bytes rounded to an integer (round 3, global rule), Node's default zlib level, a literal `→`, removed exports comma-separated. `rewrote N` counts the text files whose content actually changed for that wasm file.
- `--strict` exit codes: 1 for "no wasm found" and for any `trimming skipped`; 0 for `nothing to trim` (both reasons). (junior default, round 2)

## API
```jsonc
// package.json of a Next.js app
{ "scripts": { "build": "next build --turbopack", "postbuild": "wasmchart trim .next" } }
```
```
wasmchart trim [dir] [--dry-run] [--verbose] [--strict]
```
Supported Next.js: the current major only (D21).

## Acceptance criteria
- [ ] `pnpm --filter @wasmchart/cli test`: builds the fixture with Turbopack, runs `wasmchart trim .next`; `assert-exports.mjs --present line_build --absent histogram_build` passes on the wasm under `.next`.
- [ ] After trimming, no in-scope file contains the old name (Vitest file scan); in the Playwright spec (against 3056), `next start` returns 404 for the old URL and 200 for the new one, the canvas has a non-background pixel and only the new name is requested. (split: junior default, round 4)
- [ ] Second run prints `nothing to trim`, exits 0, and changes no file (hash of `.next` before/after).
- [ ] `--dry-run` changes no file.
- [ ] Corrupt wasm planted at the discovered location with a matching name: exit 0 with `trimming skipped`, files byte-identical to before; with `--strict`, exit 1.
- [ ] Synthetic `.next` tree (generated in a temp dir by the test) where one referencing file can't be rewritten (read-only): files restored, exit 0 (`--strict`: 1). Skipped with a message when `process.getuid?.() === 0` (root ignores `chmod`).
- [ ] Synthetic tree with two wasm files where the second one's rewrite fails: both are restored (global transaction), no summary line is printed.
- [ ] `wasmchart trim <a file>` exits 1 with `not found`.
- [ ] `wasmchart trim missing-dir` exits 1; an unknown flag exits 1 with usage.

## Testing
Vitest in `packages/cli/tests/` (X12): `next build` on a temp copy of the fixture, plus synthetic-tree unit tests. Playwright through the root config (T1; `next start` as a `webServer` entry). Nothing built is committed.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] README: postbuild setup, flags, exit codes, messages
- [ ] One `minor` changeset naming `@wasmchart/cli` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: CLI name and bin? → A: `@wasmchart/cli`, bin `wasmchart` (repo: docs/decisions.md D3)
- Q: Other CLI commands? → A: none (repo: docs/decisions.md D13)
- Q: License? → A: root files copied verbatim (repo: docs/decisions.md D4, X12)
- Q: Versioning and changeset? → A: fixed group; one `minor` (repo: docs/decisions.md D7, X12)
- Q: Which Next.js versions? → A: current major only (repo: docs/decisions.md D21)
- Q: Are CLI messages D22 warnings? → A: no (repo: docs/decisions.md X1)
- Q: What if the spike is missing or says unsafe? → A: start only after WART-55 merges; unsafe → block (author; repo: docs/decisions.md D12)
- Q: Step 6 failure exit code? → A: the atomic rule wins: restore, exit 0 (`--strict`: 1) (author)
- Q: `.next/cache`? → A: excluded from rewrite and verification (author)
- Q: Discovery rules, multiple files, none found, no charts detected? → A: as in Behaviour (junior default)
- Q: Argument parsing, packaging, output format, dry-run? → A: `parseArgs`; tsup; formats as in Behaviour (junior default)
- Q: Restore failures? → A: in-memory backup; restore error exits 1 (junior default)
- Q: CI job? → A: `cli-turbopack` in `ci.yml`, made required via WART-10's `protect-main.sh` in WART-10's order (junior default; mechanism: author, round 3)
- Q: Fixture and platforms? → A: workspace member, temp-copy builds; CI runs Linux only, macOS best-effort (junior default)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: Failures in steps 2–3? → A: same rule as the others: `trimming skipped: <message>`, exit 0, `--strict` 1 (junior default, round 2)
- Q: Failure rule per file or global? → A: one global transaction; any failure restores everything; summaries only after full success (junior default, round 2)
- Q: `--dry-run` output? → A: `would trim <old> → <new>` per file, then the summary prefixed `would` (junior default, round 2)
- Q: `dir` is a file or unreadable? → A: same `not found` message, exit 1 (junior default, round 2)
- Q: `--strict` combinations? → A: 1 for no wasm and any skip; 0 for nothing to trim (junior default, round 2)
- Q: tsup source and fixture workspace glob? → A: copy WART-3/WART-43's tsup setup; add `packages/cli/tests/fixtures/*` to `pnpm-workspace.yaml` here (junior default, round 2)
- Q: Read-only test as root? → A: skipped when `getuid() === 0` (junior default, round 2)
- Q: What does "rewrote N files" count? → A: changed text files, per wasm file (junior default, round 2)
- Q: WART-6 and binaryen pin? → A: WART-6 added to depends-on; binaryen pinned to `@wasmchart/trim`'s exact version (author, round 2, matching WART-45)
- Q: Where is the temp copy and how does it resolve deps? → A: git-ignored `packages/cli/tests/.tmp/…`, `node_modules` symlinked to the fixture's; idempotent `prepare-turbopack.mjs` (author, round 3)
- Q: How do Vitest and Playwright fit together; port? → A: both call the prepare script; spec `turbopack.spec.ts` in `chromium-webgl2`; `next start -p 3056`; CI runs Vitest then Playwright (author, round 3)
- Q: What does the fixture's client component do? → A: copy of WART-55's app, canvas only (junior default, round 3)
- Q: Output streams? → A: errors to stderr, the rest to stdout (junior default, round 3)
- Q: `<dir>` in messages? → A: as typed (junior default, round 3)
- Q: `--verbose` / `--help` format? → A: as in Behaviour (junior default, round 3)
- Q: No hash segment; name collisions? → A: insert `-<8hex>`; equal name = nothing to trim; existing file overwritten and restored (junior default, round 3)
- Q: KB unit? → A: 1024 bytes (author, round 3)
- Q: Do destructive tests share `.next` with Playwright? → A: no; per-test temp copies (junior default, round 4)
- Q: Synthetic tree contents? → A: dist wasm files at WART-55 locations plus a chunk with `wasmchart:chart:line`; read-only file fails the second (junior default, round 4)
- Q: Mixed trimmed / nothing-to-trim output? → A: one line per file, exit 0 (junior default, round 4)
- Q: Forcing a rebuild of `.tmp`? → A: delete it; no staleness check (junior default, round 4)
- Q: Which checks run where? → A: file scan in Vitest; 404/200 and draw in Playwright (junior default, round 4)
- Q: `--dry-run` with `--verbose` / `--strict`? → A: `would …` lines; normal failure rule (junior default, round 4)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Spike finding (WART-55): the report is `docs/spikes/turbopack-trim.md` and it is positive for the rename + rewrite. The marker finding (question 6) affects chart detection here too: needs re-grooming together with WART-43.
- Assumed (round 4): the `wasmchart: ` prefix goes on every message except the `Usage:` line itself; `.wasm` files not starting with `canvas`/`gpu` are never trimmed but are covered by verification; the CLI version is the fixed-group version read into the bundle at build time; CI is Linux only; symlinks under `.next` are not followed.
- Assumed: WART-55 merged with a positive report (it wins where it differs); tsup config, `engines.node` and `binaryen` pin copied from WART-3/4/43, `@wasmchart/trim` bundled with `noExternal`; tests run the built `dist` bin (a `pretest` build); CI Linux only, symlinks not followed; text rewriting is UTF-8 `replaceAll`, a file counts as changed only if its content differs.
- Spike report: `docs/spikes/turbopack-trim.md` (WART-55).
- Plan "Where trimming runs in 0.1": Next.js with Turbopack.

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: step 6 exit code → author: the atomic rule wins, exit 0
- B2: missing or negative spike → author: depends on WART-55 merged; unsafe → block (D12)
- B3: what is scanned under `.next` → author: exclude `cache/`; rest junior default (X14)
- B4: dependencies → author/T2: deps completed
- B5: discovery rules → junior default (X14)
- B6: no charts detected → junior default (X14)
- B7: CI job → junior default (X14)
- C1: argument parsing → junior default (X14)
- C2: packaging → junior default (X14); X12 changeset
- C3: output formats → junior default (X14)
- C4: fixture details → junior default (X14)
- C5: platforms → junior default (X14)
- C6: restore failures → junior default (X14)
- C7: synthetic test tree → junior default (X14)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: steps 2–3 failures follow the same skip rule → junior default (unknown chart names no longer throw, WART-43 round 2)
- B2: one global transaction across all wasm files → junior default
- C1: `--dry-run` output format → junior default
- C2: `dir` is a file or unreadable → `not found`, exit 1 → junior default
- C3: `--strict` combinations → junior default
- C4: tsup from WART-3/WART-43; fixture workspace glob added here → junior default
- C5: read-only test skipped as root → junior default
- C6: `rewrote N` counts changed text files per wasm → junior default
- Assumptions made explicit: start after WART-55; WART-43 API as specified; backup includes removing the new file; verification scans all in-scope files; CI Linux only. WART-6 added to depends-on and binaryen pinned to the trim pin (author, matching WART-45)

### Round 3
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: temp copy in git-ignored `packages/cli/tests/.tmp/`, `node_modules` symlinked → author (guess)
- B2: shared idempotent prepare script; spec in `chromium-webgl2`; port 3056; CI runs Vitest then Playwright → author (guess, port 3056)
- B3: fixture copies WART-55's app → junior default
- C1–C3, C5, C6: streams, as-typed dir, `--verbose`/`--help` format, no-hash fallback, collisions → junior default
- C4: required via `protect-main.sh` in WART-10's order → author (global rule)
- KB = 1024 (was 1000) → author (global rule)
- Assumptions made explicit in Notes

### Round 4
Verdict: NOT READY (no blocking questions). Folded C1–C6 as guessed:
- C1: mutating tests use per-test temp copies of `.next` → junior default
- C2: synthetic trees from dist wasm plus a marked chunk → junior default
- C3: one line per wasm file for mixed results, exit 0 → junior default
- C4: no staleness check; delete `.tmp` → junior default
- C5: file scan in Vitest, HTTP and draw checks in Playwright → junior default
- C6: dry-run verbose lines and failure rule → junior default
- Assumptions made explicit in Notes

### Round 5: READY
