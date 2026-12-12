---
id: WART-44
title: Build the Vite trimming plugin
status: ready
groomed: 2026-12-11, 6 rounds
tracker: https://linear.app/theboiler/issue/WART-44
depends-on: [WART-3, WART-4, WART-5, WART-6, WART-10, WART-28, WART-30, WART-34, WART-42, WART-43]
---

## Why
Vite (and Nuxt, SvelteKit, Astro, which build on it) is the most common bundler for our users. Without a plugin, Vite apps ship every chart's wasm code. Done when a Vite app that registers only `line` ships a wasm file with no histogram code, with one line of config.

## Scope
**In scope**
- `packages/vite-plugin` (new, published `@wasmchart/vite-plugin`): tsup, ESM only, `.d.ts`, `exports: { ".": { types, import } }`, `engines.node` from WART-3; default export `wasmchart(options?)`. Bundles `@wasmchart/trim` (WART-43); `binaryen` is a runtime dependency pinned to the same exact version as `@wasmchart/trim` (C4).
- Test workspaces `packages/vite-plugin/tests/vite-<major>/` (one per supported Vite major), building shared fixture sources in `packages/vite-plugin/tests/fixtures/{line-only,histogram-only,auto}` through that major's `build()` API. Layout (junior default, round 2):
  - `pnpm-workspace.yaml` gains `packages/vite-plugin/tests/*`.
  - Each `vite-<major>` is a `"private": true` package named `@wasmchart/vite-plugin-tests-vite-<major>` containing only `package.json` (`vite` pinned exactly, C4; `@wasmchart/vite-plugin`, `@wasmchart/canvas`, `@wasmchart/gpu` as `workspace:*`), a `vitest.config.ts` whose `include` points at the shared test files in `packages/vite-plugin/tests/shared/*.test.ts`, and a `test` script `vitest run`. No `build` or `typecheck` scripts, so `pnpm -r build`/`typecheck` skip them; changesets ignores private packages (or they are listed in its `ignore`).
  - `packages/vite-plugin`'s own `test` script is `pnpm -r --filter "./packages/vite-plugin/tests/*" test`, so `pnpm --filter @wasmchart/vite-plugin test` runs every major. The root Vitest include (`packages/*/tests/**/*.test.ts`) is unchanged; the shared files sit under `tests/shared/` and are excluded from the root run by a root `exclude` entry `packages/vite-plugin/tests/**`.
- License files copied from the root (X12); package in the changesets fixed group (D7).

**Out of scope**
- Nuxt/SvelteKit smoke apps (WART-50); vanilla Vite smoke app (WART-48).
- Dev-server trimming; Rollup without Vite.
- Inlined wasm (`assetsInlineLimit`), `build.lib` mode and `experimental.renderBuiltUrl`: not trimmed (README says so).
- D22 codes: plugin messages are build-time messages, not D22 warnings (X1).

## Behaviour
- Plugin `name: 'wasmchart'`, `apply: 'build'`, `enforce: 'post'`.
- **Client only:** acts when `this.environment?.name === 'client'` if the Environment API exists, else when `config.build.ssr` is falsy. (junior default)
- In `generateBundle`:
  1. Find wasm assets whose original file name has the **basename** `canvas.wasm` or `gpu.wasm` (`asset.originalFileNames` when that field exists on the Vite major, feature-detected; otherwise `asset.name`); the path is not checked, so the stub packages match, and so would a user asset with that basename (accepted). (basename: junior default, round 4) None found → do nothing, silently.
  2. `findUsedCharts` over the `code` of every `.js`/`.mjs`/`.cjs` chunk of this output (not assets), vendor chunks included. The same set is used for both wasm assets and passed to `trimWasm` as is: `trimWasm` ignores names with no `_build` export (WART-43 round 2), so no filtering here.
  3. `trimWasm`. If something was removed: emit the trimmed bytes with `this.emitFile({ type: 'asset', fileName: path.posix.join(path.posix.dirname(old), hashedFileName('canvas' | 'gpu', bytes)), source })` (a root-level asset with `assetsDir: ''` gets a bare file name; no test needed; round 3) (if that name already exists in the bundle it has the same bytes, so the existing asset is reused), delete the old asset, and replace the old **basename** with the new one in every `.js`, `.mjs`, `.cjs`, `.html`, `.css` and `.json` asset (including `.vite/manifest.json` when `build.manifest` is on). Directory and `base` prefix are left alone. `.map` files are not rewritten. A file containing the old basename zero times is left alone silently. (base name: author)
  - Chunk file names (hashes) are **not** recomputed after the in-place rename; the old wasm name is not kept. Accepted: a cached old chunk would request the deleted wasm name until the chunk name changes for another reason. SRI `integrity` attributes are not updated. The README says both. (junior default, round 2)
  4. If nothing was removed (`no-charts-detected`, `nothing-to-remove`), the asset is left untouched (same name and bytes).
- Each wasm asset is processed independently; a failure on one does not affect the other.
- Any exception (including a chunk that can't be read): `this.warn('[wasmchart] trimming skipped: <message>')`; the bundle is left untouched; the build never fails because of trimming.
- `@wasmchart/trim` (and so Binaryen) is imported lazily with a dynamic `import()` inside `generateBundle`.
- `options.enabled` (default `true`): `false` returns a plugin that does nothing and does not load binaryen.
- `options.verbose` (default `false`): one `this.info` line per wasm, e.g. `[wasmchart] canvas.wasm: kept line; removed histogram; gzip 120 KB -> 80 KB` (gzip via `zlib.gzipSync` at its default level, KB = 1024, rounded to an integer); also logs the no-charts / nothing-to-remove cases. Without `verbose` those cases are silent. No test on the exact text beyond containing `kept` and `removed`. (junior default; format: round 2)
- **Vite versions (D21):** check npm on the day work starts and support the latest major and the one before, each pinned exactly. If the latest major is Rolldown-based, the same behaviour and criteria apply; use only plugin APIs that exist in both majors. Differences are handled by feature detection at runtime (as in the client-only rule), never by reading the Vite version. The chosen versions (and whether Rolldown-based) are recorded in a README "Supported Vite versions" line and in the PR description. (author; round 2: junior default)

## API
```ts
// vite.config.ts
import wasmchart from '@wasmchart/vite-plugin';
export default { plugins: [wasmchart()] };

export interface WasmchartPluginOptions { enabled?: boolean; verbose?: boolean }
export default function wasmchart(options?: WasmchartPluginOptions): import('vite').Plugin;
```
Peer dependency `vite`: `^<prev>.0.0 || ^<latest>.0.0` for the two majors chosen.

## Acceptance criteria
Every criterion passes with both pinned Vite majors. The package (`@wasmchart/canvas` or `@wasmchart/gpu`) is chosen per test with a `resolve.alias`.
- [ ] `pnpm --filter @wasmchart/vite-plugin test` builds `line-only` with each package; `assert-exports.mjs --present line_build --absent histogram_build` passes on the emitted wasm (CI assertion from the breakdown).
- [ ] `histogram-only` ships no `line_build`; `auto` (imports `@wasmchart/<pkg>/auto` and uses the WART-42 `<wasm-chart>` element) ships both and its wasm keeps its original name and bytes: the shipped wasm's bytes equal the input package's `dist/<pkg>.wasm`, and its file name is the one Vite gives without the plugin (no plugin-added hash). (round 3)
- [ ] No non-`.map` file in `dist/` contains the old wasm basename; with `build.manifest: true`, the manifest names the new file.
- [ ] Playwright (`chromium-webgl2`, canvas; spec `packages/vite-plugin/tests/browser/line-only.spec.ts`): the `line-only` output (built with the canvas package and the latest pinned Vite major only, by the `webServer` command itself: `pnpm --filter @wasmchart/vite-plugin-tests-vite-<latest> exec vite build --config ../fixtures/line-only/vite.config.ts --outDir ../../.out/line-only && pnpm --filter @wasmchart/vite-plugin-tests-vite-<latest> exec vite preview --config ../fixtures/line-only/vite.config.ts --outDir ../../.out/line-only --port 4176 --strictPort`; output in the git-ignored `packages/vite-plugin/tests/.out/line-only`) served on 4176 (a `webServer` entry in the root config, T1; 4176 avoids WART-56's 4174, WART-45's 4175 and the 4173 preview default). The WART-10 browser jobs run `pnpm build` (which builds `@wasmchart/vite-plugin` and the canvas wasm) before Playwright; this ticket adds that step if it is missing. The served app draws its chart (non-background pixel at the plot centre) and requests only the new wasm name: `page.on('request')` collects `.wasm` URLs; there must be exactly one, its basename equals the single `.wasm` file in `tests/.out/line-only`, and its response status is 200. (round 4: junior default)
- [ ] Corrupt wasm: a test-only plugin with `enforce: 'pre'` truncates the wasm asset in `generateBundle`; the build succeeds, a warning matching `/^\[wasmchart\] trimming skipped: /` is emitted (captured with a `customLogger` whose `warn` records strings, plus `build.rollupOptions.onwarn` recording too; the assertion passes if either recorded it, so both majors work), and the shipped wasm is byte-identical to the truncated input.
- [ ] `wasmchart({ enabled: false })` output is byte-identical to a build without the plugin: the same fixture and config is built twice (with and without the plugin) and every output file is compared by path and bytes.
- [ ] Two wasm assets (canvas and gpu) in one bundle are trimmed independently: the test builds two tiny valid wasm modules with Binaryen's text API (each exporting `line_build` and `histogram_build`), aliases `@wasmchart/canvas` and `@wasmchart/gpu` to stub packages in `tests/fixtures/stubs/` that reference them via `new URL('./canvas.wasm', import.meta.url)` / `gpu.wasm`, and runs a real `build()` in each `vite-<major>` workspace, no mocks. (junior default, round 2)

## Testing
Vitest in `packages/vite-plugin/tests/` (X12) driving each major's `build()`; Playwright spec through the root config (T1). Workspace packages, not tarballs (WART-48 tests tarballs).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] README: one-line setup, options, the not-trimmed cases, "Supported Vite versions", the note that chunk hashes are not recomputed and SRI is not updated, and the source-map note: "Source maps are not updated: they may reference the old wasm name and be offset by the length difference." 
- [ ] One `minor` changeset naming `@wasmchart/vite-plugin` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Package name? → A: `@wasmchart/vite-plugin` (repo: docs/decisions.md D3)
- Q: License files? → A: copied verbatim from the root (repo: docs/decisions.md D4, X12)
- Q: Versioning and changeset? → A: fixed group; one `minor` changeset (repo: docs/decisions.md D7, X12)
- Q: Which Vite versions, Rolldown? → A: latest major + previous, pinned; check npm on the start day; same criteria if Rolldown-based (repo: docs/decisions.md D21, C4; author)
- Q: Are plugin messages D22 warnings? → A: no; no code, not in `docs/warnings.md` (repo: docs/decisions.md X1)
- Q: New file base name? → A: `canvas` / `gpu` (author)
- Q: Source maps in the old-name scan? → A: excluded (author)
- Q: Corrupt-wasm fixture? → A: a test-only pre-plugin truncates the asset (author)
- Q: What if trimming fails? → A: warn, ship untrimmed, build passes (author, from plan)
- Q: Client detection? → A: `this.environment.name === 'client'`, else `!config.build.ssr` (junior default)
- Q: Replacement scope; unusual asset configs? → A: basename only in js/mjs/cjs/html/css/json; inline/lib/renderBuiltUrl not handled (junior default)
- Q: Fixture layout and package choice? → A: per-major workspace packages; alias per test (junior default)
- Q: Package build? → A: tsup, ESM only (junior default)
- Q: Verbose output and no-chart case? → A: `this.info` lines; silent without verbose (junior default)
- Q: Draw check scope? → A: canvas, Chromium (junior default)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: Test workspace layout and scripts? → A: `packages/vite-plugin/tests/*` in the pnpm workspace; private per-major packages with exact `vite`, shared test files, `pnpm -r --filter` from the plugin's `test` (junior default, round 2)
- Q: How is the two-wasm test built? → A: tiny valid modules from Binaryen's text API, stub packages, real `build()` per major (junior default, round 2)
- Q: How is the warning captured? → A: `customLogger.warn` and `onwarn`, either suffices (junior default, round 2)
- Q: Chunk hashes after the rename, SRI? → A: accepted as is, documented in the README (junior default, round 2)
- Q: README source-map note? → A: maps not updated; may reference the old name and be offset (junior default, round 2)
- Q: Verbose number format? → A: default gzip level, KB = 1024, integer (junior default, round 2)
- Q: Name collision, zero occurrences, unreadable chunk? → A: reuse the asset; silent; warn path (junior default, round 2)
- Q: Record chosen Vite versions? → A: README line and PR description (junior default, round 2)
- Q: Feature detection or version checks? → A: feature detection only (junior default, round 2)
- Q: Names from `findUsedCharts` with no `_build` export? → A: passed through; `trimWasm` ignores them (WART-43 round 2)
- Q: WART-6 and binaryen pin? → A: WART-6 added to depends-on; binaryen pinned to `@wasmchart/trim`'s exact version (author, round 2, matching WART-45)
- Q: Who builds the `line-only` fixture for Playwright, and where does output go? → A: the `webServer` command builds then previews from `tests/.out/line-only`; browser jobs run `pnpm build` first; spec in `tests/browser/` (author, round 3)
- Q: Vite resolves `--outDir` against the fixture `root`; where does the line-only output land? → A: `packages/vite-plugin/tests/.out/line-only`; build and preview both pass `--outDir ../../.out/line-only` (relative to `tests/fixtures/line-only`); the spec reads the single `.wasm` from that same directory (junior default, round 5)
- Q: Test workspace package names; plugin's own Vite? → A: `@wasmchart/vite-plugin-tests-vite-<major>`; the plugin devDepends on the latest major, pinned exactly, besides its `peerDependencies` range (junior default, round 3)
- Q: Directory for a root-level asset? → A: `path.posix.join(dirname(old), name)` (junior default, round 3)
- Q: References for "original name and bytes" and "byte-identical"? → A: input `dist/<pkg>.wasm`; build twice and compare every file (junior default, round 3)
- Q: Match on basename or resolved path? → A: basename only (junior default, round 4)
- Q: How do fixtures resolve imports? → A: `root` = fixture dir, `resolve.alias` to absolute workspace paths, plugin from `dist` by relative path (junior default, round 4)
- Q: "Requests only the new wasm name"? → A: exactly one `.wasm` request, name = output file, status 200 (junior default, round 4)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Assumed (round 4): `assert-exports.mjs` is WART-43's `packages/trim/bin/assert-exports.mjs` (comma-separated names, built from `dist/`); the `enforce: 'pre'` truncating plugin acts only in `generateBundle`, before this plugin; only the client environment is processed, SSR builds untouched and silent; Vite majors chosen from npm on the start day.
- `@wasmchart/vite-plugin` itself devDepends on the latest supported Vite major, pinned exactly (C4), for its `.d.ts` build, besides its `peerDependencies` range. Each shared fixture folder has its own `vite.config.ts` (the plugin plus the alias under test). Fixtures have no `package.json` or `node_modules`: each config sets `root` to its fixture directory, maps `@wasmchart/canvas`, `@wasmchart/gpu` (and their `/auto` subpaths) with `resolve.alias` to **absolute paths** of the workspace packages' built entries, and imports the plugin by relative path from `packages/vite-plugin/dist`. If that fails, take the simplest working option and explain it in the PR. (junior default, round 4) `packages/vite-plugin/tests/.out/` is git-ignored.
- Plan "Where trimming runs in 0.1": Vite, including Nuxt, SvelteKit and Astro.

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: Vite majors and Rolldown → author: check npm on the start day; same criteria if Rolldown-based (D21, C4)
- B2: client vs SSR detection → junior default (X14)
- B3: unusual asset configs → junior default (X14)
- B4: new name and replacement scope → author: base `canvas`/`gpu`; `.map` excluded from the scan
- B5: fixture layout → junior default (X14)
- B6: corrupt-wasm fixture → author: a test-only pre-plugin
- B7: package build → junior default (X14)
- C1: draw check scope → junior default (X14)
- C2: plugin messages and D22 → X1 (exempt)
- C3: verbose output → junior default (X14)
- C4: no-charts warning → junior default (X14)
- C5: manifest test → junior default (X14)
- C6: both packages in one app → junior default (X14)
- C7: `auto` fixture check → junior default (X14)
- C8: other READMEs → junior default (X14)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: test workspace layout and scripts → junior default (plus a root Vitest `exclude` so shared files run only per major)
- B2: two-wasm test with Binaryen-built modules and stub packages → junior default
- B3: warning captured via `customLogger` and `onwarn` → junior default
- B4: chunk hashes not recomputed, SRI ignored, documented → junior default
- C1: source-map note text → junior default
- C2: verbose format → junior default
- C3: collision, zero occurrences, unreadable chunk → junior default
- C4: versions recorded in README and PR → junior default
- C5: feature detection only → junior default
- WART-43 round 2: `trimWasm` ignores unknown names; this plugin passes `findUsedCharts` output straight through
- Assumptions made explicit: JS chunks only for `findUsedCharts`; `emitFile` path; lazy import; byte-identical comparison setup; Playwright on latest major; `auto` fixture uses `<wasm-chart>`; manifest covered by the `.json` rule

### Round 3
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: `webServer` builds then previews `tests/.out/line-only`; browser jobs run `pnpm build` first; spec at `tests/browser/line-only.spec.ts` → author (guess)
- C1: workspaces named `@wasmchart/vite-plugin-tests-vite-<major>`; plugin devDepends on latest Vite, pinned → author (guess)
- C2: `path.posix.join` for root-level assets → author (guess)
- C3: `auto` compared with input `dist/<pkg>.wasm`; `enabled: false` built twice and compared → author (guess)
- KB = 1024 in verbose output (already the case)
- Assumptions made explicit: wasm arrives as a Vite asset via `new URL`, match `originalFileNames` with feature-detected `name` fallback; WART-43 trim route; plugin tests in `pnpm -r test` after wasm builds; manifest via the `.json` rule

### Round 4
Verdict: NOT READY (no blocking questions). Folded:
- C1: basename match → junior default
- C2: `resolve.alias` to absolute paths, `root` = fixture dir → junior default
- C3: exactly one `.wasm` request returning 200; stray "(author, round 3)" removed from the criterion → junior default / author
- Assumptions made explicit in Notes

### Round 5
- C1: `--outDir` resolves against the fixture root; changed both webServer commands to `../../.out/line-only` → junior default

### Round 6: READY
