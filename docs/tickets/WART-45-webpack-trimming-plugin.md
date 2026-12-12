---
id: WART-45
title: Build the webpack trimming plugin
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-45
depends-on: [WART-3, WART-4, WART-5, WART-6, WART-10, WART-28, WART-30, WART-34, WART-42, WART-43]
---

## Why
webpack 5 apps, including Next.js built with webpack, otherwise ship every chart's wasm code. Done when a webpack 5 line-only app ships a wasm file with no histogram code.

## Scope
**In scope**
- `packages/webpack-plugin` (new, published `@wasmchart/webpack-plugin`): its own tsup config with `format: ['esm', 'cjs']` and a CJS entry where `require('@wasmchart/webpack-plugin')` returns the class (`module.exports = WasmchartPlugin`, via `cjsInterop` or a one-line shim); types `.d.ts` (`export default class`) and `.d.cts` (`export =`); `exports` with `import`/`require` and matching `types`. Bundles `@wasmchart/trim`; `binaryen` is a runtime dependency pinned to the same exact version as `@wasmchart/trim` (C4, no range). Source in `src/index.ts`; `WebpackError` and `Compilation` come from `compiler.webpack`, so there is no direct runtime import of webpack. Node version, `engines` and tsup version follow WART-3 and the other packages.
- Fixtures in `packages/webpack-plugin/tests/fixtures/{line-only,histogram-only,auto}`; webpack 5 pinned exactly (latest 5.x, C4) as devDependency; peer `webpack@^5.0.0`. Fixture contents (junior default, round 2):
  - Each fixture has `src/index.js`, `index.html` (a `<div id="chart" style="width:640px;height:400px">` and a `<script src="main.js">`, copied to the output by a small inline plugin in the fixture config) and `webpack.config.js`, resolving the workspace packages' built `dist/`.
  - `line-only`: imports `createChart`, `register` and `line` from `@wasmchart/canvas`, registers `line`, draws `{ type: 'line', series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4], y: [5, 5, 5, 5, 5] } }] }` (a horizontal line at the middle of the y domain) into `#chart`.
  - `histogram-only`: the same with `histogram` and `data: { values: [1, 2, 2, 3, 3, 3, 4, 4, 5] }`.
  - `auto`: imports `@wasmchart/canvas/auto` (WART-42) and puts a `<wasm-chart>` with the histogram spec in the page.
  - `CHART_PKG` (`canvas` default, or `gpu`): the config sets `resolve.alias: { '@wasmchart/canvas': '@wasmchart/' + CHART_PKG }`, so fixture sources always import `@wasmchart/canvas`.
- License files copied from the root (X12); changesets fixed group (D7).

**Out of scope**
- Next.js smoke app (WART-50); vanilla webpack smoke app (WART-48).
- webpack 4, dev-server/watch, Rspack.
- `experiments.asyncWebAssembly` (wasm imported as a module) and persistent-cache specifics: not handled, no warning.
- D22 codes: plugin messages are not D22 warnings (X1).

## Behaviour
- **Eligibility** (checked in `thisCompilation`, top-level compilation only, never child compilers): `mode === 'production'`, compiler name not `server` or `edge-server`, and `target` not containing `node` or `electron-main` (string or array entries; anything else, including `false` and browserslist, counts as web). (junior default)
- Hook `compilation.hooks.processAssets` at stage `Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_SIZE + 1` (after Terser, before `OPTIMIZE_HASH`):
  1. Find wasm assets whose `info.sourceFilename`, with `\` replaced by `/`, matches `/@wasmchart\/(canvas|gpu)\/dist\/\1\.wasm$/` (installed packages) or `/(^|\/)packages\/(canvas|gpu)\/dist\/\2\.wasm$/` (workspace packages, which webpack resolves to their real path with the default `resolve.symlinks: true`). The fixtures keep the default `resolve.symlinks`. (junior default, round 2). None found → nothing happens, silently; with `verbose`, one logger line `no wasmchart wasm found`.
  - Each matching asset (canvas and gpu in one compilation, or the same wasm under two asset names) is processed independently by asset name, with the same used-charts set. (junior default, round 2)
  2. `findUsedCharts` over all JS assets of the compilation; the result is passed to `trimWasm` as is (it ignores names with no `_build` export, WART-43 round 2).
  3. `trimWasm`. If nothing was removed, the asset is untouched (name and bytes).
  4. Otherwise **always rename**: `compilation.renameAsset(old, <dir>/hashedFileName('canvas' | 'gpu', bytes))`, `updateAsset` with the trimmed `RawSource`, and replace the old basename in every `.js`, `.mjs`, `.html`, `.css`, `.json` asset (string replace; source maps not fixed; `.map` files not rewritten). This works whether or not the original name contained a content hash, so no stale-cache path exists. (author: base name; always-rename: author)
- Errors (any exception): `compilation.warnings.push(new WebpackError('[wasmchart] trimming skipped: <message>'))`; assets untouched; build passes.
- Options `{ enabled?: boolean = true; verbose?: boolean = false }`; `verbose` logs through `compilation.getLogger('wasmchart').info(...)` (kept/removed charts, gzipped before/after). `enabled: false`, development mode and skipped compilers give output byte-identical to a build without the plugin, with no warning.

## API
```js
// webpack.config.js (CJS)
const WasmchartPlugin = require('@wasmchart/webpack-plugin');
module.exports = { plugins: [new WasmchartPlugin()] };
// webpack.config.mjs (ESM)
import WasmchartPlugin from '@wasmchart/webpack-plugin';
```
```ts
export default class WasmchartPlugin { constructor(options?: { enabled?: boolean; verbose?: boolean }); apply(compiler: import('webpack').Compiler): void }
```

## Acceptance criteria
The package (canvas or gpu) is chosen per fixture build with a `CHART_PKG` env var read by the fixture's webpack config (`resolve.alias`).
- [ ] `pnpm --filter @wasmchart/webpack-plugin test`: `line-only` with each package in the default production config; `assert-exports.mjs --present line_build --absent histogram_build` passes; the wasm name differs from the `enabled: false` build's, and no non-`.map` output file contains the old name.
- [ ] The same with `optimization.realContentHash: false`.
- [ ] `histogram-only` ships no `line_build`; `auto` keeps both with the original name and bytes.
- [ ] Playwright (`chromium-webgl2`, canvas): the Vitest suite builds `line-only` with the canvas package into `packages/webpack-plugin/tests/.out/line-only-canvas/` (git-ignored); a tiny `node:http` static server (`packages/webpack-plugin/tests/serve.mjs`, `webServer` entry in the root config, T1, fixed port 4175, `webServer.command` runs the plugin's `pretest` build and the fixture build first if `.out/` is missing) serves it; the canvas pixel at (320, 200) is not `#ffffff`. (junior default, round 2)
- [ ] Corrupt wasm: a test-only plugin tapping `processAssets` at `PROCESS_ASSETS_STAGE_ADDITIONAL` truncates the wasm asset; the build passes with a warning matching `/^\[wasmchart\] trimming skipped: /`; the shipped wasm is byte-identical to the truncated input.
- [ ] `mode: 'development'`, a compiler named `server`, and `enabled: false` all leave output byte-identical to a build without the plugin: two builds into separate output directories, comparing every file name and its bytes recursively (production defaults keep module and chunk ids deterministic).
- [ ] Both `require()` (CJS config) and `import` (ESM config) of the packed package construct the plugin and run a build. The test runs `pnpm pack` into a temp dir, extracts it into a temp project's `node_modules/@wasmchart/webpack-plugin`, and symlinks the workspace's `webpack` and `binaryen` next to it (no network); the package's `pretest` runs its tsup build. (junior default, round 2)

## Testing
Vitest in `packages/webpack-plugin/tests/` (X12) using webpack's Node API, test timeout 120 s (Binaryen plus several production builds), Node version from WART-3; Playwright through the root config (T1). Workspace packages (tarballs in WART-48).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] README: CJS and ESM setup, a Next.js `webpack(config, { isServer })` snippet (the skip rule makes it safe for server compilers), options
- [ ] One `minor` changeset naming `@wasmchart/webpack-plugin` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Package name? → A: `@wasmchart/webpack-plugin` (repo: docs/decisions.md D3)
- Q: License? → A: root files copied verbatim (repo: docs/decisions.md D4, X12)
- Q: Versioning and changeset? → A: fixed group; one `minor` (repo: docs/decisions.md D7, X12)
- Q: Which webpack? → A: webpack 5 only, latest 5.x pinned (repo: docs/decisions.md D21, C4)
- Q: Are plugin messages D22 warnings? → A: no (repo: docs/decisions.md X1)
- Q: New file base name; `.map` in the scan; corrupt fixture? → A: `canvas`/`gpu`; `.map` excluded; test-only earlier-stage plugin (author)
- Q: Rely on RealContentHashPlugin? → A: no; always rename ourselves so the name changes in every config (author, resolving the junior's B2)
- Q: Asset detection? → A: `info.sourceFilename` suffix match after normalisation (junior default)
- Q: Stage? → A: `OPTIMIZE_SIZE + 1` (junior default)
- Q: Eligibility rules? → A: as in Behaviour (junior default)
- Q: CJS packaging? → A: dual build with `require()` returning the class (junior default)
- Q: Fixtures, server, baseline? → A: `CHART_PKG` env, `node:http` server, `enabled: false` baseline (junior default)
- Q: Verbose channel; untouched cases; asyncWebAssembly? → A: webpack logger; no rename when nothing removed; not handled (junior default)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: `sourceFilename` match for workspace symlinks? → A: two regexes, installed `@wasmchart/<pkg>/dist/<pkg>.wasm` and workspace `packages/<pkg>/dist/<pkg>.wasm`; default `resolve.symlinks` (junior default, round 2)
- Q: Fixture contents and `CHART_PKG` alias? → A: as in Scope; sources import `@wasmchart/canvas`, aliased to `@wasmchart/${CHART_PKG}` (junior default, round 2)
- Q: Playwright build, port, pixel? → A: Vitest builds into `tests/.out/`; `serve.mjs` on 4175; pixel (320, 200) not `#ffffff` (junior default, round 2)
- Q: Packed-package test? → A: `pnpm pack`, extract into a temp project, symlink workspace `webpack`/`binaryen`, no network (junior default, round 2)
- Q: No matching wasm asset? → A: silent; `verbose` logs `no wasmchart wasm found` (junior default, round 2)
- Q: Two wasm assets or duplicates? → A: each processed independently by asset name, same set (junior default, round 2)
- Q: WART-6 dependency, binaryen pin? → A: WART-6 added; binaryen pinned to `@wasmchart/trim`'s exact version (author, round 2)
- Q: Test timeout? → A: 120 s, Node from WART-3 (junior default, round 2)
- Q: Byte-identical comparison? → A: separate output dirs, recursive name + bytes compare (junior default, round 2)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Plan "Where trimming runs in 0.1": webpack 5, including Next.js built with webpack.

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: identifying wasm assets → junior default (X14); author: base `canvas`/`gpu`
- B2: realContentHash without `[contenthash]` → author: always rename ourselves
- B3: stage vs minification → junior default (X14)
- B4: CJS/ESM packaging → junior default (X14)
- B5: eligible compilations → junior default (X14)
- B6: fixtures, corrupt wasm, server, baseline → junior default (X14); author: corrupt wasm from a test-only earlier plugin
- C1: webpack version and peer range → D21, C4
- C2: verbose output → junior default (X14)
- C3: replacement scope → author: `.map` excluded
- C4: untouched cases → junior default (X14)
- C5: Next.js README snippet → junior default (X14)
- C6: asyncWebAssembly and cache → junior default (X14)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: two `sourceFilename` regexes (installed and workspace paths) → junior default (backreferences written per pattern)
- B2: fixture contents and `CHART_PKG` alias → junior default
- B3: Playwright build dir, `serve.mjs` on port 4175, pixel rule → junior default
- B4: packed-package test via `pnpm pack` and a temp project, no network → junior default
- C1: no wasm found → silent, `verbose` line → junior default
- C2: each asset processed independently → junior default
- C3: WART-6 added to depends-on; binaryen pinned to `@wasmchart/trim`'s exact version → author override
- C4: 120 s timeout → junior default
- C5: recursive byte comparison → junior default
- Assumptions made explicit: `src/index.ts`, `WebpackError` via `compiler.webpack`, renamed asset in the same directory, Node/engines/tsup from WART-3; verbose gzip sizes via `node:zlib`, not asserted

### Round 3: READY
