---
id: WART-46
title: Build the esbuild trimming plugin and verify it with Angular
status: ready
groomed: 2026-12-11, 5 rounds
tracker: https://linear.app/theboiler/issue/WART-46
depends-on: [WART-3, WART-4, WART-5, WART-6, WART-10, WART-28, WART-30, WART-34, WART-42, WART-43]
---

## Why
esbuild users and Angular CLI apps (whose default builder is esbuild-based but takes no plugins) otherwise ship every chart's wasm code, and esbuild does not copy `new URL('./x.wasm', import.meta.url)` assets on its own. Done when an esbuild build and an Angular app each ship a trimmed wasm that loads.

## Scope
**In scope**
- `packages/esbuild-plugin` (new, published `@wasmchart/esbuild-plugin`): tsup, ESM + `.d.ts`; default export `wasmchart(options?)` returning an esbuild `Plugin`. Bundles `@wasmchart/trim`; `binaryen` runtime dependency pinned to the same exact version as `@wasmchart/trim` (C4). The plugin uses esbuild's `Plugin` type only (no runtime import of esbuild); for the `.d.ts` build, `esbuild` is also a devDependency pinned to the same exact version as `esbuild-latest` (not a runtime dependency). (junior default, round 3)
- Plain fixtures `packages/esbuild-plugin/tests/fixtures/{line-only,histogram-only,auto}`:
  - `line-only`: `register(line)` + `createChart` with a line spec from `@wasmchart/canvas` (alias to gpu per test).
  - `histogram-only`: the same with `histogram` and a fixed `values` array.
  - `auto`: imports `@wasmchart/canvas/auto` and uses `<wasm-chart>` (WART-42).
  - Each plain fixture folder has a static `index.html` that loads `./main.js` and holds a 640×400 container. (author, round 3)
- Two esbuild versions (D21) as pnpm aliases in devDependencies (`esbuild-latest`, `esbuild-prev`); every plain test imports `build` from each alias and runs against both. The gpu variant uses esbuild's `alias` option (`'@wasmchart/canvas': '@wasmchart/gpu'`). Each (esbuild version × package) Vitest build writes to its own fresh temp outdir (`fs.mkdtemp`), never to the fixture folder, so it cannot race with Playwright. (junior default, round 3)
- **Playwright build** (author, round 3): a Playwright `globalSetup` (`packages/esbuild-plugin/tests/browser/global-setup.ts`, wired through the root config's per-project setup, T1) builds each plain fixture once with `esbuild-latest`, the canvas package and the plugin into the git-ignored `tests/fixtures/<name>/dist-pw/`, and copies the fixture's `index.html` there. The port-4177 `webServer` serves `packages/esbuild-plugin/tests/fixtures/` statically (WART-42's `scripts/static-server.mjs --root <dir> --port 4177`); pages are `/<name>/dist-pw/index.html`.
- **Draw check** (author, round 3): released builds have no X7 hook, so the spec waits with `expect.poll` (up to 10 s) until a pixel at the plot centre differs from the pixel at (2,2). The pixels are read from an element screenshot of the first `canvas` found (Playwright locators pierce open shadow roots): `locator('canvas').first().screenshot()` gives a PNG, which is decoded in the page (`createImageBitmap` on the blob, drawn to a 2D scratch canvas, `getImageData`), so no context-type issues and no extra dependency. The same helper (`tests/browser/draw-check.ts`) serves the Angular check.
- Angular fixtures `packages/esbuild-plugin/tests/fixtures/angular-<major>-line-only` (latest Angular major and the one before, D21), **canvas package only**. `main.ts` imports `register` and `line` from `@wasmchart/canvas`, calls `register(line)`, and imports `@wasmchart/canvas/element` (WART-42; defines `<wasm-chart>` without registering charts, unlike `auto`). The root component uses `<wasm-chart [spec]="spec" style="display:block;width:640px;height:400px">` with `CUSTOM_ELEMENTS_SCHEMA` and a fixed line spec. (junior default, round 2) Each is built with `@angular-builders/custom-esbuild:application` of the matching major and `angular.json` `plugins: ["./wasmchart.plugin.mjs"]`. `wasmchart.plugin.mjs` is `import wasmchart from '@wasmchart/esbuild-plugin'; export default wasmchart();` (a plugin object; if that builder major requires an array, `export default [wasmchart()]`, noted in the PR). The Angular project name is `app`, so output is `dist/app/browser`. Both Angular fixtures are pnpm workspace members (added to `pnpm-workspace.yaml`), `"private": true`, depending on `@wasmchart/esbuild-plugin` and `@wasmchart/canvas` via `workspace:*`; Angular and `@angular-builders/custom-esbuild` share the major and are pinned exactly (C4): every `@angular/*` package (incl. `@angular/cli`, `@angular/build`, `@angular/compiler-cli`) at one exact version per major, `typescript` pinned exactly to a version in that major's required range (round 4). `ng build` uses the default production configuration. (junior default, round 3–4)
- **`test:angular`** (author, round 4): runs `pnpm --filter @wasmchart/esbuild-plugin build`, then `ng build --base-href /angular-<major>-line-only/dist/app/browser/` in each Angular fixture, then one `playwright test --project=chromium-webgl2 packages/esbuild-plugin/tests/browser/angular.spec.ts`, which visits both majors' URLs. One `webServer` entry on port 4178 serves `packages/esbuild-plugin/tests/fixtures/` statically (WART-42's `static-server.mjs --root <dir>`); pages are `http://localhost:4178/angular-<major>-line-only/dist/app/browser/`.
- **Prebuilt packages** (author, round 4): locally, the package's `pretest` (and `pretest:angular`) runs `pnpm -w build`, so `@wasmchart/canvas`/`gpu` `dist/` and their wasm exist for Vitest, the Playwright `globalSetup` and the Angular builds. In CI, the `esbuild-angular` job has `needs: build` and downloads the wasm and `dist` artifacts exactly as WART-10's `browser` job does (no Rust toolchain in the job), then runs the plugin build and the tests.
- Angular fallback (junior default, round 4): if the builder's `onEnd` result lacks `metafile` or `outputFiles`, the plugin reads the JS files from the output directory (`dist/app/browser`) and writes the trimmed wasm there, without the metafile.
- If Angular's builder itself emits a copy of the wasm, the plugin's Angular fallback path deletes that copy so the end result is exactly one `canvas-<hash>.wasm`; noted in the PR. (junior default, round 3)
- Scripts: `test` (plain esbuild, both versions) and `test:angular` (separate CI job).
- CI (author, round 3): this PR adds an `esbuild-angular` job to the WART-10 workflow (same Node version) running `pnpm --filter @wasmchart/esbuild-plugin test:angular`, and makes it required by adding `esbuild-angular` to the list in WART-10's `scripts/protect-main.sh`, in WART-10's order: the checks report on the PR, then `protect-main.sh` is run, then the merge. No other branch-protection change.
- License files copied from the root (X12); changesets fixed group (D7).

**Out of scope**
- The Angular smoke app across both packages (WART-49); vanilla esbuild smoke app (WART-48).
- Detecting watch/serve: the plugin runs on every `onEnd`, rebuilds included; watch/serve is not tested or documented.
- Angular's default `@angular/build:application` builder without custom-esbuild.
- D22 codes: plugin messages are not D22 warnings (X1).

## Behaviour
- `setup(build)`: force `build.initialOptions.metafile = true` (left on in the result). If `build.initialOptions.format` is set and is not `'esm'`, print `console.warn('[wasmchart] trimming skipped: format must be "esm"')` once in `setup` and do nothing in `onEnd`; the build does not fail. (junior default, round 2)
- `onEnd(result)`, only when `result.errors.length === 0`:
  1. From `result.metafile.outputs`, take every JS output (from disk, or `result.outputFiles` when `write: false`).
  2. Find references to `canvas.wasm` / `gpu.wasm`: any string literal ending in `canvas.wasm` or `gpu.wasm` inside `new URL(…, import.meta.url)`, minified or not; only the file-name part is replaced later, the directory prefix is kept. No reference found → do nothing, print nothing (also under `verbose`). Resolve the source wasm with `build.resolve('@wasmchart/<pkg>/<pkg>.wasm', { resolveDir: absWorkingDir, kind: 'url-token' })` (so other plugins' `onResolve` apply). If resolving fails (missing dependency, strict layout, a plugin error): `console.warn('[wasmchart] trimming skipped: could not resolve <pkg>.wasm: <message>')`, leave the JS untouched, build passes. (junior default, round 2)
  3. `findUsedCharts` once over **all** JS outputs together (one union set), applied to every referenced wasm; `trimWasm` (it ignores names with no `_build` export, WART-43 round 2). (junior default, round 2)
  4. Write the result as `hashedFileName('canvas' | 'gpu', bytes)` into each distinct directory that holds a referencing JS file, and replace the referenced file name in those JS files. When nothing is removed (or `enabled: false`), still copy the untouched wasm under `hashedFileName` of its bytes (esbuild does not copy it otherwise).
- `outdir` and `outfile` are supported (for `outfile`, the wasm goes beside the JS file); tests cover a single `outdir` without splitting. `outfile` is implemented but untested, and the README does not call it tested. (junior default; round 4)
- `write: false`: add/replace entries in `result.outputFiles` instead of writing to disk.
- Errors: `console.warn('[wasmchart] trimming skipped: <message>')`, copy the untrimmed wasm under its hashed name, build passes.
- `verbose` (KB = 1024 bytes, rounded to an integer; round 3): one `console.log` line per wasm, e.g. `[wasmchart] trimmed canvas.wasm 412 KB → 301 KB (gzip 141 KB → 104 KB), removed histogram_build`; for the copy-only cases (`enabled: false`, nothing removed, trimming skipped) `[wasmchart] copied canvas.wasm unchanged (<reason>)`. No test on `verbose` output. (junior default; copy-only line: round 2)
- **Angular:** try `onEnd` first. If Angular's builder does not let `onEnd` change its output, use the smallest supported Angular-side hook that makes the criterion pass (e.g. a second export for Angular's `indexHtmlTransformer` or post-build step), documented in the README; block per D12 only if nothing works. (junior default)
- Versions (D21, C4): esbuild 0.x treats each `0.N` as a major: support the latest `0.N` and the one before. Angular: latest major and the one before. All pinned exactly. If an Angular major won't run on WART-3's Node version, use the newest release of that major that does and note it in the PR. (junior default)

## API
```ts
import { build } from 'esbuild';
import wasmchart from '@wasmchart/esbuild-plugin';
await build({ entryPoints: ['src/main.ts'], bundle: true, format: 'esm', outdir: 'dist', plugins: [wasmchart()] });

export default function wasmchart(options?: { enabled?: boolean; verbose?: boolean }): import('esbuild').Plugin;
```
Peer `esbuild` is computed from the two pinned versions on the day work starts: exactly `^0.<N-1>.0 || ^0.<N>.0` (C4; note that `^0.x` covers only that minor); the Angular fixtures silence the peer warning with `pnpm.peerDependencyRules`. Output must be `format: 'esm'`.

## Acceptance criteria
- [ ] `pnpm --filter @wasmchart/esbuild-plugin test` (both esbuild versions): each test cleans `dist/` before building and asserts exactly one `canvas-*.wasm` or `gpu-*.wasm` (matching the aliased package) is shipped, zero or several fail; `line-only` with each package ships a wasm where `assert-exports.mjs --present line_build --absent histogram_build` passes.
- [ ] `histogram-only` ships no `line_build`; `auto` keeps both.
- [ ] `write: false` gives the same file names and byte-identical contents as `write: true` for the same fixture.
- [ ] Playwright (`chromium-webgl2`, canvas): each plain fixture's `dist-pw/` build (from the `globalSetup`, esbuild-latest) served by the static server (`webServer` entry, T1, port 4177) draws its chart (the draw check in Scope).
- [ ] `pnpm --filter @wasmchart/esbuild-plugin test:angular`: `ng build` (production) of each `angular-<major>-line-only` ships exactly one `canvas-*.wasm` in `dist/app/browser`, with no `histogram_build`, and the served app draws its line chart (Playwright, `chromium-webgl2`, one run visiting both majors at `http://localhost:4178/angular-<major>-line-only/dist/app/browser/`, built with the matching `--base-href`, using the same draw-check helper).
- [ ] The `esbuild-angular` job is in `scripts/protect-main.sh` and listed as required on `main`.
- [ ] A non-`esm` `format` and an unresolvable wasm each print their `trimming skipped:` warning, leave the JS untouched, and the build passes.
- [ ] Corrupt wasm: a test-only plugin listed before ours redirects `onResolve` for `canvas.wasm` to a truncated copy (the first 64 bytes of the real file, written to a temp dir at test time); the build passes, a warning matching `/^\[wasmchart\] trimming skipped: /` is printed, and the shipped wasm is byte-identical to the truncated copy.
- [ ] `enabled: false` copies the untouched wasm under `hashedFileName` of its bytes (bytes compared).

## Testing
Vitest in `packages/esbuild-plugin/tests/` (X12) via esbuild's JS API; Angular fixtures in a separate CI job; Playwright through the root config (T1). Workspace packages (tarballs in WART-48/49).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] README: esbuild setup; Angular setup with `@angular-builders/custom-esbuild` and `CUSTOM_ELEMENTS_SCHEMA`
- [ ] One `minor` changeset naming `@wasmchart/esbuild-plugin` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Package name? → A: `@wasmchart/esbuild-plugin` (repo: docs/decisions.md D3)
- Q: License? → A: root files copied verbatim (repo: docs/decisions.md D4, X12)
- Q: Versioning and changeset? → A: fixed group; one `minor` (repo: docs/decisions.md D7, X12)
- Q: Which esbuild and Angular versions? → A: latest + previous, pinned; for 0.x a `0.N` counts as a major (repo: docs/decisions.md D21, C4; 0.x reading: author)
- Q: Are plugin messages D22 warnings? → A: no (repo: docs/decisions.md X1)
- Q: Base name; corrupt fixture? → A: `canvas`/`gpu`; a test-only plugin before ours (via `onResolve`) (author)
- Q: How does Angular load the plugin? → A: `@angular-builders/custom-esbuild` (author, from plan)
- Q: Who copies the wasm for esbuild? → A: the plugin, always, under a hashed name (author)
- Q: Failure mode? → A: warning, untrimmed copy, build passes (author)
- Q: Fixture contents? → A: as in Scope (junior default)
- Q: Angular `onEnd` doesn't reach the output? → A: smallest supported Angular hook; block only if nothing works (junior default)
- Q: Two esbuild versions layout? → A: pnpm aliases, every plain test runs both (junior default)
- Q: Watch/serve detection? → A: none; trims on every `onEnd` (junior default)
- Q: Output shapes; verbose; `write: false` equality; peer range; Angular Node; scripts? → A: as in Behaviour/Scope (junior default)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: How does the Angular fixture register only `line` and define `<wasm-chart>`; which package? → A: canvas only; `register(line)` + `@wasmchart/canvas/element` in `main.ts` (junior default, round 2)
- Q: Resolve failure or non-esm format? → A: warn `trimming skipped: …`, leave JS untouched, build passes; non-esm warned once in `setup` (junior default, round 2)
- Q: Used-chart set across outputs? → A: one union set from all JS outputs (junior default, round 2)
- Q: No wasm reference? → A: do nothing, print nothing (junior default, round 2)
- Q: Peer range? → A: exactly the two pinned `0.N` minors (junior default, round 2)
- Q: Locating the shipped wasm? → A: clean `dist/`, exactly one `canvas-*`/`gpu-*` wasm (junior default, round 2)
- Q: Verbose no-op line? → A: `copied <pkg>.wasm unchanged (<reason>)`, untested (junior default, round 2)
- Q: WART-6 and binaryen pin? → A: WART-6 added to depends-on (it gates WART-43's route); binaryen pinned to `@wasmchart/trim`'s exact version (author, round 2, matching WART-45)
- Q: How do plain fixtures become pages; what does 4177 serve? → A: per-fixture `index.html`; Playwright `globalSetup` builds into `dist-pw/`; server serves `tests/fixtures/` (author, round 3)
- Q: How does the draw check wait and read pixels? → A: `expect.poll` 10 s, centre pixel vs (2,2), first canvas piercing shadow roots; no X7 hook (author, round 3)
- Q: `wasmchart.plugin.mjs`, workspace wiring, project name? → A: `export default wasmchart()`; workspace members with `workspace:*`; build plugin first; project `app` (junior default, round 3)
- Q: `esbuild` type resolution? → A: devDependency pinned to `esbuild-latest`'s version (junior default, round 3)
- Q: Who adds `test:angular` to CI; required? → A: this PR adds the `esbuild-angular` job and adds it to `protect-main.sh` in WART-10's order (author, round 3)
- Q: gpu alias and outdirs? → A: esbuild `alias`; fresh temp outdir per combination (junior default, round 3)
- Q: Angular emitting its own wasm copy? → A: the fallback removes it; exactly one remains (junior default, round 3)
- Q: How does one 4178 server serve both Angular majors? → A: serve `tests/fixtures/`, `--base-href` per major; `test:angular` = both builds then one Playwright run (author, round 4)
- Q: How do built packages and wasm exist for tests and CI? → A: `pretest` runs `pnpm -w build`; CI job `needs: build` and downloads artifacts like WART-10's `browser` job (author, round 4)
- Q: Angular deps and `ng build` config? → A: all `@angular/*` at one exact version per major, `typescript` pinned, default production config (junior default, round 4)
- Q: Angular `onEnd` without metafile/outputFiles? → A: read JS from the output directory (junior default, round 4)
- Q: Test `outfile`? → A: no; implemented, not claimed as tested (junior default, round 4)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Assumed (round 4): the wasm reference in the published JS is `new URL('<…>canvas.wasm', import.meta.url)` and esbuild leaves it untouched; stale sourcemaps and metafile after the rewrite are acceptable; fixture pages need only static serving; the `esbuild-angular` job uses WART-10's Node version.
- Assumed: `@wasmchart/<pkg>/<pkg>.wasm` resolves through WART-3's `exports`; stale sourcemaps and entry hashes after the rename are acceptable; `write: false` results compared by basename and bytes; warnings asserted by spying on `console.warn`; no wasm references → nothing done; no D22 codes.
- Plan "Where trimming runs in 0.1": esbuild reads the metafile when the build ends; Angular via custom-esbuild.

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: fixture contents and dependencies → junior default (X14); T2
- B2: Angular `onEnd` limits → junior default (X14)
- B3: two esbuild versions → junior default (X14)
- B4: corrupt-wasm fixture → author: a test-only plugin before ours
- B5: watch/serve detection → junior default (X14)
- C1: plugin messages and D22 → X1 (exempt)
- C2: output shapes → junior default (X14)
- C3: verbose output → junior default (X14)
- C4: `enabled: false` output → junior default (X14)
- C5: esbuild peer range and Angular → junior default (X14)
- C6: Angular Node version → junior default (X14)
- C7: Angular test script → junior default (X14)
- C8: `write: false` equality → junior default (X14)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: Angular fixtures canvas only, `register(line)` + `@wasmchart/canvas/element` → junior default
- B2: resolve failure and non-esm format warn and skip, build passes → junior default
- C1: one union used-chart set → junior default
- C2: no reference → silent → junior default
- C3: peer range from the two pinned minors → junior default
- C4: exactly one shipped wasm per test → junior default
- C5: verbose copy-only line, untested → junior default
- Assumptions made explicit: WART-6 added to depends-on (as for WART-45); esbuild aliases; reference matching rule; truncated copy made at test time; Angular `webServer` on `dist/<app>/browser`; binaryen pinned to the trim pin

### Round 3
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: per-fixture `index.html`; Playwright `globalSetup` builds `dist-pw/` with esbuild-latest + canvas; 4177 serves `tests/fixtures/` → author (guess)
- B2: `expect.poll` 10 s pixel check, no X7 hook → author (guess)
- B3: `export default wasmchart()`; workspace members; plugin built first; project `app` → junior default
- C1: `esbuild` devDependency pinned → junior default
- C2: new `esbuild-angular` job, made required via `protect-main.sh` in WART-10's order → author (global rule)
- C3: esbuild `alias`, temp outdir per combination → junior default
- C4: Angular's own copy removed → junior default
- KB = 1024 stated for the verbose line (global rule)
- Assumptions made explicit in Notes

### Round 4
Verdict: NOT READY. Folded:
- B1: one 4178 server over `tests/fixtures/`, `--base-href` per major; `test:angular` builds both then one Playwright run → author (guess)
- B2: `needs: build` + artifacts like WART-10's `browser` job; local `pretest` runs `pnpm -w build` → author (guess)
- C1: all `@angular/*` exact per major, `typescript` pinned, default production config → junior default
- C2: fallback reads JS from the output dir → junior default
- C3: `outfile` untested, not claimed → junior default
- Assumptions made explicit in Notes

### Round 5: READY
