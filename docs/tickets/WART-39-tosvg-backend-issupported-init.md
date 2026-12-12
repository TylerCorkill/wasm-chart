---
id: WART-39
title: Add toSVG, backend, isSupported and init options with an API parity test
status: ready
groomed: 2026-12-11, 5 rounds
tracker: https://linear.app/theboiler/issue/WART-39
depends-on: [WART-5, WART-9, WART-10, WART-21, WART-26, WART-27, WART-28, WART-30, WART-34, WART-36, WART-56]
---

## Why
The two packages promise one identical API (D2), so swapping the import changes nothing. This ticket adds the remaining public surface (SVG export, backend reporting, support check, init options) and a test that fails the build if the packages ever drift apart.

**Start condition** (author, round 4, per C9): do not start until every `depends-on` ticket is merged; if one isn't, leave a blocked note and stop. If a merged dependency's signature differs slightly from what this ticket quotes (e.g. `Handle::to_svg`, `setWarningsEnabled`, `wrapGpuInit`, snapshot file names), adapt to the merged code and list each difference in the PR.

## Scope
**In scope**
- `packages/api/src/handle.ts`: public `toSVG()` (over WART-36's Rust `Handle::to_svg`, X7) and `backend`.
- `packages/api/src/index.ts`: `isSupported()`, the full `init(options)` type and option handling (`gpu`, `warnings`).
- `packages/api/src/hooks.ts` (new, internal): `registerHooks({ onAcquired, probe, initGpu })`, called once by each package's `index.ts` at import. `onAcquired()` is called by `handle.ts` when a handle's `backend` first becomes non-null after a build; `probe()` is the package's `isSupported` probe (canvas: `getContext('2d')`; gpu: by stored backend); `initGpu(gpu)` applies the `gpu` option (canvas: warn W040; gpu: `wrapGpuInit`'s handling). Defaults are no-ops. Neither `registerHooks` nor the hooks are in the public exports or the `.d.ts`, so both packages' declarations stay identical and the parity test is unaffected. (author, round 4)
- `packages/api/src/warn.ts` (owned by WART-28, X1): add `warnPage(code, message)` (dedup per page), and wire `init({ warnings })` to WART-28's `setWarningsEnabled`.
- `packages/canvas/src/`: accept `init({ gpu })`, ignore it, warn W040.
- `packages/gpu/src/gpu-init.ts` (WART-9's `wrapGpuInit(loader)`): **extended in place**, not replaced. It keeps validating `gpu.backend`, storing the value and calling `set_gpu_backend_pref`; this ticket changes its invalid-value message, replaces its "too late" rejection with the W041 rule, adds the forced-`'webgpu'` probe and exposes the stored value to `isSupported()`. WART-9's `packages/gpu/tests/init-gpu.test.ts` is updated to match (message and too-late cases). (junior default, round 2)
- `InitOptions`: the `gpu` key moves into `@wasmchart/api`'s `InitOptions` (below), so both packages export the identical declaration (D2, parity test). WART-9's intersection `ApiInitOptions & { gpu?: … }` in the gpu package is removed; the gpu package re-exports the api type as `InitOptions`. (author, round 2)
- `scripts/check-dist.mjs` (WART-5, WART-8): `isSupported` and `Backend` are added to the exact export list for both packages (the current list plus these two). (junior default, round 2)
- `docs/warnings.md`: rows for W040 and W041 in the X1 table `| Code | Message | When | Added by |` (create the file with that header if it doesn't exist).
- API reports: per-package `packages/<pkg>/api-extractor.json` against `dist/index.d.ts`, reports committed at `packages/<pkg>/etc/<pkg>.api.md`; root script `pnpm api:check` runs api-extractor without `--local`, so a stale report fails CI.
- `packages/conformance/tests/api-parity.test.ts` (X12 test path) and its `test:parity` script.

- Update WART-9's playground specs for the new `init` behaviour (forced `'webgpu'` now probes `requestAdapter()` and rejects with no adapter): in `tests/browser/gpu-clear.spec.ts` (and `tests/browser/playground.spec.ts` if it asserts the same case), the forced-webgpu case in `chromium-webgl2` (`/?renderer=gpu&gpuBackend=webgpu`) now expects the WebGPU-not-available message in `#spec-error` (the playground already shows `init` rejections there, WART-9) instead of a `console.error` starting with `wasmchart:`; `#status` still stays `backend: pending`.

**Out of scope**
- Server-side SVG without a DOM (D10).
- `init({ wasm })` input handling (WART-5; only the type is shared here).
- `defineElement` (WART-42).
- WART-26's own backend-mismatch message (stays in WART-26).
- Recovery after device loss (WART-40).

## Behaviour
**`toSVG(): string`**
- Calls `Handle::to_svg` (WART-36), which renders the current scene with the Rust SVG renderer (`text: true`) at the chart's current CSS size; DPR is ignored (scene units are CSS px). Because WART-36 runs stages 2–7 eagerly, the scene already reflects every `update`/`setData` call, even if the render frame is pending. (junior default)
- A zero-size chart returns a valid `<svg width="0" height="0" …>`. (junior default)
- "Ready" = the Rust handle exists and its build succeeded; GPU device state is irrelevant. Before that, and also when the build failed, it throws `Error('wasmchart: chart is not ready')` (same text in both packages); after `destroy`, the destroyed error (WART-36). (round 2: junior default)
- Same output in both packages for the same spec and size.

**`backend`**: `'canvas2d' | 'webgpu' | 'webgl2' | null`. `null` until the renderer is chosen: canvas → `'canvas2d'` once the handle is built; gpu → the page's backend once the device/context is acquired, `null` if acquisition failed. Fixed for the page (X9). (junior default)

**`isSupported(): Promise<boolean>`** — never throws (every probe in try/catch); `false` when `typeof document === 'undefined'`; never instantiates wasm; not memoised. Always requires `WebAssembly`. Probes use a throwaway canvas; a WebGL2 probe context is released with `WEBGL_lose_context` afterwards. (junior default)
- Canvas: `getContext('2d')` is non-null.
- Gpu, by the stored `gpu.backend` (default `'auto'`, also before any `init`): `'auto'` → an adapter from `navigator.gpu?.requestAdapter()`, or, if `navigator.gpu` is missing or `requestAdapter()` resolves `null`, a WebGL2 context; `'webgpu'` → an adapter only (A4); `'webgl2'` → a WebGL2 context.

**`init(options?)`**
- Resolves when wasm is instantiated (WART-5). `wasm` handling, including the rejection after loading started, is WART-5's.
- **Order inside `init`** (both packages): 1. apply `warnings` (`setWarningsEnabled`); 2. validate `gpu.backend` (gpu package; an invalid value rejects, `warnings` already applied); 3. store `gpu` and print W040/W041 if due, **synchronously, before any wasm loading starts**; 4. hand the rest of the options (without `gpu`/`warnings`) to the loader. So W040/W041 are printed even if loading later fails. (junior default, round 2)
- **"Acquired"** means the first `gpu_handle_new` (WART-26) has resolved; `gpu-init.ts` has an internal `markAcquired()` (not exported from the package index) that the gpu package registers as `onAcquired` via `registerHooks`; the shared `handle.ts` calls the registered `onAcquired` once its `backend` becomes non-null after a build, which sets the module-level `acquired` flag. The canvas package registers no `onAcquired`. Unit tests reach it through the fake-build path. (junior default, round 2; wiring: author, round 4)
- **Stored options:** the latest `gpu` value passed before acquisition wins, including a value passed after loading has started (WART-9's "too late" rejection is removed). If loading has already finished, the wrapper calls `set_gpu_backend_pref` again with the new value so Rust uses it at acquisition. `isSupported()` reads the stored value (default `'auto'` before any `init`). Options are stored at the call, whatever the outcome. (junior default; round 2)
- **Forced `'webgpu'`** (gpu package): after loading wasm, `init` calls `requestAdapter()`; if it is `null`, `init` rejects with `Error('wasmchart: WebGPU is not available (init({ gpu: { backend: "webgpu" } }))')`. Later `init()` calls reject the same way, re-probing `requestAdapter()` on every call (not cached); a `requestAdapter()` that throws is treated like `null`. (round 3: junior default) Charts created afterwards stay blank with no extra warning. `'auto'` and `'webgl2'` don't probe in `init`; the device stays lazy (WART-26). (junior default)
- Invalid `backend` value → `init` rejects with `TypeError('wasmchart: gpu.backend must be "auto", "webgpu" or "webgl2"')`. This replaces WART-9's message `wasmchart: init({ gpu: { backend } }) must be …`; WART-9's unit test is updated. (junior default; round 2)
- Canvas package: any `gpu` value other than `undefined` (including `{}` and `{ backend: 'auto' }`) → `warnPage('W040', 'init({ gpu }) is ignored by @wasmchart/canvas')`, printed in all builds (D22), once per page. (examples: junior default, round 4)
- Gpu package: `init({ gpu })` after the device/context was acquired is ignored (stored value unchanged) with `warnPage('W041', 'init({ gpu }) must be called before the first chart')`.
- **`warnPage` dedup**: per page, keyed by the full printed line, in a module-level `Set` in `warn.ts`. No reset export; tests isolate with `vi.resetModules()`. A second W040 with the same text is not printed again. When warnings are disabled (`setWarningsEnabled(false)`), `warnPage` prints nothing and does **not** add the line to the `Set`, so a later call with warnings enabled still prints it. (junior default, round 2; suppression: junior default, round 3)
- `warnings`: an explicit `true`/`false` (compared with `=== false` / `=== true`) calls `setWarningsEnabled`; the last explicit value wins; omitting the key leaves the setting unchanged. Errors are unaffected. (junior default)
- Printed form (X1): `[wasmchart W040] init({ gpu }) is ignored by @wasmchart/canvas`. W040/W041 are JS-only, so no Rust constants.

**Parity test** (`packages/conformance/tests/api-parity.test.ts`)
- Runs `pnpm build` and `pnpm pack` for both packages, unpacks into a temp dir, then:
  1. Compares the sorted `Object.keys(await import(pkg))`, ignoring keys starting with `__` and symbol keys (X7).
  2. Generates a fresh api-extractor report for each unpacked package by running api-extractor programmatically (`Extractor.invoke` with `localBuild: true`) against its unpacked `dist/index.d.ts`, using a config object built in the test (no repo `tsconfig`), writing reports to a temp dir; then compares the two reports after replacing every `@wasmchart/canvas` with `@wasmchart/gpu` in the canvas report text. The committed `etc/*.api.md` files are not used here (they are checked by `pnpm api:check`). (junior default, round 3)
- Meta-test: copies one unpacked `dist` into a temp dir, appends `export const extra = 1;` to its `index.js` and `export declare const extra: number;` to `index.d.ts`, runs the same comparison on the tampered copy, and asserts that **both** the key comparison and the report comparison fail.
- Test timeout: 5 minutes for the file (two builds, two packs). The Node test of the packed canvas `dist` (W040) reuses the tarball packed here.

## API
```ts
export interface InitOptions {
  wasm?: string | URL | Response | ArrayBuffer;        // as WART-5
  gpu?: { backend?: 'auto' | 'webgpu' | 'webgl2' };     // default 'auto' (A4)
  warnings?: boolean;                                   // default true (D22)
}
export function init(options?: InitOptions): Promise<void>;
export function isSupported(): Promise<boolean>;
export type Backend = 'canvas2d' | 'webgpu' | 'webgl2';
export interface Chart {
  readonly backend: Backend | null;
  toSVG(): string;
}
// packages/api/src/warn.ts (internal), added beside WART-28's warn/setWarningsEnabled:
export function warnPage(code: string, message: string): void;
```
Identical declarations in both packages. The SVG renderer is already in both wasm files; no trimming impact.

## Acceptance criteria
- [ ] `pnpm --filter @wasmchart/conformance test:parity` passes, and the meta-test (extra export) makes the comparison fail.
- [ ] `pnpm api:check` passes in CI; editing a public type without updating the report fails it.
- [ ] Playwright: `toSVG()` for the line spec committed by WART-30 and the histogram spec committed by WART-34 equals their `tests/snapshots/<name>.snap.svg` files (X16; fetched from WART-56's conformance page server, X15) byte for byte, at the size those specs define, in both packages.
- [ ] Playwright: `toSVG()` after `update({ title: 'x' })` without waiting a frame contains `x`.
- [ ] Playwright: `backend` is `'canvas2d'` (canvas); for gpu, the value matches the project (`'webgpu'` in `chromium-webgpu`, `'webgl2'` in `chromium-webgl2`), and `'webgl2'` with `gpu: { backend: 'webgl2' }` in either. Recorded as an annotation (T1).
- [ ] Playwright (`chromium-webgl2`): `init({ gpu: { backend: 'webgpu' } })` rejects with the WebGPU-not-available error and `isSupported()` then returns `false`.
- [ ] WART-9's forced-webgpu playground case (`chromium-webgl2`, `/?renderer=gpu&gpuBackend=webgpu`) passes with the updated expectation: `#spec-error` contains `WebGPU is not available`, no chart is created, `#status` stays `backend: pending`.
- [ ] Playwright: `isSupported()` returns `true` for both packages in Chromium. Vitest: `false` in Node.
- [ ] Vitest (canvas package, `getContext` stubbed, `vi.resetModules()` between tests): `init({ gpu: { backend: 'webgl2' } })` logs exactly one `console.warn` starting with `[wasmchart W040]`; `init({ warnings: false, gpu: {} })` logs nothing; an invalid backend in the gpu package rejects with the TypeError.
- [ ] Node test against the packed production `dist` of `@wasmchart/canvas`: with `console.warn` spied, `init({ gpu: {} })` with no `wasm` option prints the W040 line synchronously; the returned promise's rejection (no wasm in Node) is caught and ignored. (junior default, round 2)
- [ ] Vitest (gpu package, WART-9's `init-gpu.test.ts` updated): after a fake first handle build, `init({ gpu: { backend: 'webgl2' } })` prints one W041 and leaves the stored value unchanged; before it, a second `init({ gpu })` after loading started is accepted and `set_gpu_backend_pref` is called with the new value.
- [ ] `pnpm check:dist` passes with `isSupported` and `Backend` in both packages' export lists.
- [ ] `docs/warnings.md` lists W040 and W041 in the X1 table format.
- [ ] Vitest (round 4): `toSVG()` on a chart whose build has not finished throws `wasmchart: chart is not ready`; canvas `init({ gpu: { backend: 'auto' } })` prints W040 once; gpu `init({ gpu: { backend: 'bogus' } })` rejects with the invalid-backend message; two forced-`'webgpu'` `init` calls each call the stubbed `requestAdapter()` (re-probe), and a throwing `requestAdapter()` gives the same rejection as `null` (all in the updated `init-gpu.test.ts` / canvas init tests).

## Testing
Browser specs using the public API run on the X15 fixture page (WART-56: `packages/conformance/page/`, whose Vite `resolve.alias` maps each package's glue to `packages/conformance/wasm/<pkg>.test.js`; the page then calls `init({ wasm: <url of <pkg>.test.wasm> })`; a release glue is never paired with a test wasm) (X7, X15).
Vitest in `packages/*/tests/` (X12) with stubs for `getContext`/`navigator.gpu`; no test-only exports. Vitest `init` cases pass `wasm` as an `ArrayBuffer` with a fake glue (as WART-9's test does) or do not await a successful load; only the warning and rejection behaviour is asserted. api-extractor reports are generated from `dist/index.d.ts` after `pnpm build`. CI wiring (junior default, round 3): `pnpm api:check` and `pnpm --filter @wasmchart/conformance test:parity` run as steps in WART-10's existing `build` job (after `pnpm build`), which is already in WART-10's `scripts/protect-main.sh` required list, so no new required check is needed; the Playwright specs run in the existing `browser (…)` jobs. If a new job turns out to be needed, its name is added to the `protect-main.sh` list in WART-10's order: the checks report on the PR, then `protect-main.sh` runs, then the merge. No other branch-protection change. Playwright specs in `packages/conformance/tests/` through the root config (T1), parametrised over package. The parity test in Node.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] api-extractor reports committed for both packages
- [ ] TSDoc on all new members
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Where does the test wasm come from? → A: WART-56's `pnpm build:wasm:test` / CI `test-wasm` artifact (repo: docs/decisions.md X15)
- Q: Must the two packages have the same API? → A: yes, one TS source (repo: docs/decisions.md D2)
- Q: WebGPU required? → A: never; used where present (repo: docs/decisions.md D5)
- Q: Server-side `toSVG`? → A: not in the MVP (repo: docs/decisions.md D10)
- Q: Low-level `renderToCanvas`/`computeScene`? → A: declined (repo: docs/decisions.md D13)
- Q: GPU option and forced WebGPU? → A: `gpu.backend` `'auto'|'webgpu'|'webgl2'`; forced `'webgpu'` without WebGPU → `isSupported()` false, `init` rejects (repo: docs/decisions.md A4)
- Q: Warning helper, format, table, codes? → A: WART-28's `warn` + `setWarningsEnabled`, plus `warnPage` here; `[wasmchart Wnnn] message`; table `| Code | Message | When | Added by |`; codes W040, W041 (repo: docs/decisions.md X1, D22)
- Q: Which snapshots does `toSVG` compare against? → A: the ones WART-30 and WART-34 commit (author)
- Q: Test location and parity exclusions? → A: `packages/conformance/tests/`; ignore `__`-prefixed and symbol keys (repo: docs/decisions.md X12, X7)
- Q: `wasm` option type? → A: includes `string`, as WART-5 (author)
- Q: `toSVG` freshness, size, zero size? → A: current scene (stages are eager), CSS px, empty svg at 0×0 (junior default)
- Q: When does forced `'webgpu'` reject; option state machine? → A: `init` probes the adapter; latest `gpu` before acquisition wins; stored regardless of outcome (junior default)
- Q: `backend` and `toSVG` readiness? → A: as in Behaviour (junior default)
- Q: Invalid option values; `warnings` toggling? → A: TypeError for bad backend; last explicit `warnings` wins (junior default)
- Q: `isSupported` probes? → A: require WebAssembly, throwaway canvas, release GL context, no memo (junior default)
- Q: api-extractor setup? → A: per-package config, `pnpm api:check` without `--local` (junior default)
- Q: Unit test isolation? → A: `vi.resetModules()`, no new exports (junior default)
- Q: Changeset? → A: one `minor` naming canvas and gpu (repo: docs/decisions.md X12)
- Q: Browser test layout? → A: root config, T1 projects (repo: docs/decisions.md T1)
- Q: WART-9's playground specs, now that `init` rejects a forced `'webgpu'` without an adapter? → A: this ticket updates them: the error is expected in `#spec-error`; depends on WART-9 (coordinator; repo: docs/decisions.md T2)
- Q: WART-9's `wrapGpuInit` vs this ticket? → A: extend `wrapGpuInit` in place; WART-39's invalid-backend message; W041 rule replaces WART-9's too-late rejection; WART-9's unit test updated (junior default, round 2)
- Q: Where does the `gpu` type live? → A: in `@wasmchart/api`'s `InitOptions`, so both packages' declarations are identical; WART-9's intersection removed (author, round 2; needed for the parity test)
- Q: What is "acquired"? → A: the first `gpu_handle_new` resolved (junior default, round 2)
- Q: When is W040 printed in Node/Vitest, and what wasm is used? → A: synchronously before loading; tests ignore the load rejection (junior default, round 2)
- Q: Order inside `init`? → A: `warnings`, then validation, then `gpu` handling and warnings, then loading (junior default, round 2)
- Q: `check-dist` export lists? → A: add `isSupported` and `Backend` in both packages (junior default, round 2)
- Q: `warnPage` dedup key? → A: the printed line, module-level `Set`, no reset export (junior default, round 2)
- Q: `toSVG()` before ready or after a failed build? → A: `wasmchart: chart is not ready` in both packages (junior default, round 2)
- Q: Where does the parity test get its reports; what does the meta-test compare? → A: api-extractor run programmatically on each unpacked `dist/index.d.ts`; the meta-test must fail both comparisons (author, round 3)
- Q: How is `api:check` made required; where do parity and `check:dist` run? → A: steps in WART-10's existing required jobs; any new job added to `protect-main.sh` in WART-10's order (author, round 3)
- Q: `warnPage` with warnings off? → A: suppressed and not recorded for dedup (junior default, round 3)
- Q: Which `Handle` sets `acquired`? → A: the JS wrapper calls internal `markAcquired()` from `gpu-init.ts` (junior default, round 3)
- Q: Repeated forced-webgpu `init`; throwing probe? → A: re-probe each call; throw treated as `null` (junior default, round 3)
- Q: Parity test timeout? → A: 5 minutes (junior default, round 3)
- Q: How does shared api code reach per-package `markAcquired`/probe? → A: internal `registerHooks({ onAcquired, probe, initGpu })` called by each `index.ts`; not public (author, round 4)
- Q: Unmerged or differing dependencies? → A: don't start until all merged; adapt to small differences, note in PR (author, round 4)
- Q: W040 for `{}` and `{ backend: 'auto' }`? → A: yes, once per page (junior default, round 4)
- Q: Test the not-ready `toSVG`, invalid-backend text, re-probe? → A: yes, Vitest cases added (junior default, round 4)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Assumed (round 4): `docs/warnings.md` and the `docs/decisions.md` items exist as described; canvas `isSupported()` does not probe WebGPU or WebGL2; api-extractor reports under `etc/` are generated once the public types settle; the parity test's `pnpm build`/`pnpm pack` run from the repo root with workspace filters.
- The breakdown's "dev warning" wording is superseded by D22 (warnings in all builds).
- Plan: "Two SDKs" (renderer options under `init({ gpu })`), "Developer API" handle surface.

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: warn helper conflict with WART-28 → X1
- B2: `docs/warnings.md` format and codes → X1
- B3: forced `'webgpu'` rejection timing → junior default (X14)
- B4: `isSupported()` before `init` → junior default (X14)
- B5: which scene `toSVG()` renders → junior default (X14)
- B6: which snapshots `toSVG()` matches → author: WART-30/34's; X16
- B7: api-extractor and parity setup → junior default (X14); X7 for exclusions
- B8: `wasm` option type → author: includes `string`, as WART-5
- C1: `backend` readiness → junior default (X14)
- C2: warning on silent WebGL2 fallback → junior default (X14)
- C3: canvas package and `gpu` keys → junior default (X14)
- C4: `warnings` toggling → junior default (X14)
- C5: `isSupported` probes → junior default (X14)
- C6: jsdom stubs → junior default (X14)
- C7: dedup state in tests → junior default (X14)
- C8: `toSVG()` before ready → junior default (X14)
- C9: changeset → X12

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: extend WART-9's `wrapGpuInit` in place, this ticket's message, W041 replaces the too-late rejection, acquired = first `gpu_handle_new` resolved → junior default; `gpu` moved into the api `InitOptions` instead of staying in the gpu-only intersection → author (the parity test needs identical declarations)
- B2: W040/W041 printed synchronously before loading; tests ignore load rejection; Node test passes no `wasm` → junior default
- C1: order `warnings` → validate → `gpu` → load → junior default
- C2: `check-dist` lists gain `isSupported`, `Backend` → junior default
- C3: `warnPage` dedup by printed line → junior default
- C4: not-ready message, failed build counts as not ready → junior default
- Assumptions made explicit: `isSupported()` defaults to `'auto'`; `'auto'` falls through to WebGL2 on a null adapter; api reports from `dist/index.d.ts`, `api:check` required in CI; W040/W041 JS-only

### Round 3
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: (b) api-extractor run programmatically on each unpacked `dist`; meta-test fails both comparisons → author (guess)
- B2: steps in WART-10's existing jobs; required-check rule = `protect-main.sh` list in WART-10's order → author (guess plus global rule)
- C1: `warnPage` suppressed and not deduped when warnings are off → junior default
- C2: JS wrapper calls internal `markAcquired()` → junior default
- C3: re-probe each forced-webgpu `init`; throw = `null` → junior default
- C4: 5-minute timeout → junior default
- Assumptions made explicit: `backend`/`toSVG` declared once in shared api source; unmerged dependency → blocked note; Node W040 test reuses the packed tarball; dedup key is the full printed line

### Round 4
Verdict: NOT READY. Folded:
- B1: internal `registerHooks({ onAcquired, probe, initGpu })` in api, called by each package's `index.ts`; not public; parity unaffected → author (guess)
- B2: start only when all dependencies are merged; adapt to small signature differences, note in PR → author (guess, C9)
- C1: any non-undefined `gpu` warns W040 once per page → junior default
- C2, C3: Vitest cases added for not-ready `toSVG`, invalid backend, re-probe → junior default
- Assumptions made explicit in Notes

### Round 5: READY
