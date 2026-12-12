---
id: WART-8
title: Clear a canvas through Canvas2D from createChart
status: ready
groomed: 2026-12-11, 4 rounds
tracker: https://linear.app/theboiler/issue/WART-8
depends-on: [WART-5, WART-10]
---

## Why
This is the first end-to-end path through the whole stack: an app calls `createChart(el, {})` from `@wasmchart/canvas`, the SDK creates a canvas, the shared loader brings up `canvas.wasm`, and Rust clears the canvas through Canvas2D to the theme background. Everything in M1 builds on this path. Solved when a page calling `createChart(el, {})` shows a canvas filled with the background colour, checked by a browser test.

## Scope
**In scope**
- `crates/wasmchart-core/src/theme/mod.rs`: `pub struct Rgba { pub r: u8, pub g: u8, pub b: u8, pub a: u8 }` and `pub const LIGHT_BACKGROUND: Rgba` = `#ffffff`, the light preset background from P7 (light is the default preset, P6). WART-20 later moves it into the full token set without changing the value.
- `crates/wasmchart-render`, feature `canvas`: adds `dep:web-sys` (features `HtmlCanvasElement`, `CanvasRenderingContext2d`) and a `canvas2d` module with `pub fn clear(ctx: &CanvasRenderingContext2d, width: u32, height: u32, color: Rgba)` (sets `fillStyle` to `rgba(r,g,b,a/255)`, `fillRect(0,0,w,h)`).
- `crates/wasmchart-wasm`, feature `canvas`: `#[wasm_bindgen] pub struct Handle` with `#[wasm_bindgen(constructor)] pub fn new_canvas2d(canvas: HtmlCanvasElement) -> Result<Handle, JsError>` (gets the `'2d'` context; error if null) and `pub fn render(&mut self) -> Result<(), JsError>` (clears the full backing store to `LIGHT_BACKGROUND`).
- `packages/api/src/create-chart.ts`: shared implementation, exported (internally, like `createLoader`) as
  ```ts
  export function createChartFactory<E>(cfg: {
    loader: Loader<E>;                                             // from WART-5
    makeRenderer: (wasm: E, canvas: HTMLCanvasElement) => void | Promise<void>;
  }): (el: HTMLElement, spec: object) => Chart;
  ```
  Each package does `export const createChart = /* @__PURE__ */ createChartFactory({ loader, makeRenderer })`. The hook may be async; it returns `void | Promise<void>` for now (WART-36 may extend it to return a renderer object). A rejected hook is reported like a load failure (`console.error('wasmchart:', err)`).
- `packages/canvas/src/index.ts`: exports `createChart` built with the loader (WART-5) and a hook that calls `new Handle(canvas)` then `render()`.
- `packages/gpu/src/index.ts`: exports the same `createChart`, with a hook that does nothing (canvas stays blank) until WART-9 wires it to the wgpu clear (A4).
- Minimal page `examples/playground/` (WART-9 extends it). This ticket creates:
  - `package.json`: `{ "name": "wasmchart-playground", "private": true, "type": "module", "scripts": { "dev": "vite" }, "dependencies": { "@wasmchart/canvas": "workspace:*" } }` (Vite comes from the root devDependency).
  - `vite.config.ts` with `optimizeDeps.exclude: ['@wasmchart/canvas', '@wasmchart/gpu']` (pre-bundling would break the `new URL('./canvas.wasm', import.meta.url)` asset).
  - `index.html` with a `<div id="chart" style="width:600px;height:300px">` and `<script type="module" src="/src/main.ts">`.
  - `src/main.ts` calling `createChart(document.getElementById('chart')!, {})` from `@wasmchart/canvas`.
- `tests/browser/helpers/pixels.ts` (shared Playwright helper, reused by WART-9): exports `readPixel(page, selector, x, y): Promise<[r, g, b, a]>` (reads one backing-store pixel of the 2d canvas matching `selector` via `getImageData`) and `centrePixel(page, selector)` (the pixel at `floor(w/2), floor(h/2)`). `canvas-clear.spec.ts` uses them.
- `packages/<pkg>/src/index.ts` also exports `createChart` and `type Chart` (next to WART-5's `init`, `InitOptions`, `VERSION`); `createChartFactory` stays internal. WART-5's export check in `scripts/check-dist.mjs` is updated to the new exact list `{ init, InitOptions, VERSION, createChart, Chart }`.
- Playwright spec `tests/browser/canvas-clear.spec.ts`, run through the single root `playwright.config.ts` from WART-10 (T1). This ticket does not create a config or add projects; it adds one `webServer` entry for the playground: `command: 'pnpm --filter wasmchart-playground dev --port 5173 --strictPort'`, `url: 'http://localhost:5173'`, `reuseExistingServer: !process.env.CI`. `pnpm build` must run before `pnpm test:browser` (the playground uses the built `dist/`).
- Unit tests in `packages/api/tests/create-chart.test.ts` (X12 path), using a per-file `// @vitest-environment happy-dom` docblock; the root Vitest config is not changed. `happy-dom` is added to root devDependencies, pinned exactly (C4).
- A changeset (`.changeset/*.md`, `minor`) naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12).

**Out of scope**
- Spec parsing/validation (WART-12); any spec content is ignored here.
- Resize and DPR-change handling (WART-37); `destroy`, `update`, `setData` (WART-36); `chart.backend` (WART-39).
- The rest of the theme tokens, the `theme` spec option and the dark preset (WART-20). Axes, marks, the full Canvas2D renderer (WART-22).
- GPU drawing: WART-9 wires the gpu package's `createChart` to the wgpu clear (A4); the real GPU renderer is WART-24.
- The package switch and spec textarea in the playground (WART-9).

## Behaviour
`createChart(el, spec)`:
1. Synchronously creates a `<canvas>` and appends it to `el`. Canvas CSS: `display:block; width:100%; height:100%`. Backing store: `width = Math.round(el.clientWidth * devicePixelRatio)`, `height = Math.round(el.clientHeight * devicePixelRatio)`, read once at creation.
2. Returns a `Chart` object immediately (before wasm is ready).
3. Calls `loader.load()`; when it resolves, calls the package hook, which renders once.
4. If either backing-store dimension is 0 after rounding (`width === 0 || height === 0`) at creation, the canvas is created with width/height 0; `loader.load()` is still called (so wasm warms up), but the hook and render are skipped (no error). The chart then stays blank: there is no re-render in this ticket (resize is WART-37).
5. If loading or rendering fails, the error is reported with `console.error('wasmchart:', err)`; `createChart` itself does not throw for async failures. It throws `TypeError('wasmchart: createChart expects an HTMLElement')` synchronously unless `typeof HTMLElement !== 'undefined' && el instanceof HTMLElement` (so a non-DOM environment also gets the TypeError, not a ReferenceError). Elements from another realm (iframe) are not supported.
6. `spec` is accepted and ignored (type `object` for now).
7. The canvas is appended without clearing `el`'s existing children; two calls on the same `el` give two canvases.

**Rust side.** `Handle::render` reads the live `canvas.width()` and `canvas.height()` at render time and clears that full area. If `getContext('2d')` returns null, `new_canvas2d` fails with `JsError("wasmchart: could not get a 2d context")` (message not tested). The colour string for `LIGHT_BACKGROUND` is `rgba(255,255,255,1)`.

## API
```ts
export interface Chart {}   // members arrive in WART-36/WART-39
export function createChart(el: HTMLElement, spec: object): Chart;
```
Identical signature exported from `@wasmchart/canvas` and `@wasmchart/gpu`. Not breaking. Adds `Handle` to `canvas.wasm` (a few KB).

## Acceptance criteria
- [ ] `tests/browser/canvas-clear.spec.ts` opens the playground, waits with `expect.poll` (Playwright's default timeout; no wall-clock assertion, X5) until the canvas inside `#chart` exists and its centre pixel (`floor(w/2), floor(h/2)` in backing-store pixels, via `getImageData`) is non-transparent, then asserts the centre pixel and pixel (1,1) are rgba(255,255,255,255). It runs in all four projects (it needs no GPU). It covers the `canvas` package; the `gpu` case is `test.skip` with a comment linking WART-9, which wires gpu drawing (T1). The skip stays; the PR notes that WART-9 should replace or un-skip it.
- [ ] The same spec asserts the canvas backing size equals `Math.round(#chart.clientWidth × devicePixelRatio)` by `Math.round(#chart.clientHeight × devicePixelRatio)`, both read in the page (600×300 CSS pixels today; a comment in the spec says WART-9 may resize the container, which is why the size is computed rather than hard-coded), and checks both pixel colours, once with `test.use({ deviceScaleFactor: 1 })` and once with `deviceScaleFactor: 2`.
- [ ] `packages/api/tests/create-chart.test.ts` (happy-dom) asserts `createChart` returns synchronously, appends one `<canvas>`, and throws `TypeError` for a non-element.
- [ ] A test asserts a 0×0 container calls `load()` once, makes no hook/render call and throws nothing (fake loader and hook counting calls).
- [ ] A test with a rejecting fake loader asserts `console.error` is called with `'wasmchart:'` as the first argument and nothing throws; it also asserts `createChart` still returns a `Chart` and the canvas is still appended to `el`. `console.error` is spied with `vi.spyOn(console, 'error').mockImplementation(() => {})` and restored afterwards.
- [ ] Unit tests also assert: the canvas style is `display:block; width:100%; height:100%`; the backing size is `Math.round(clientWidth × dpr)` × `Math.round(clientHeight × dpr)` with `clientWidth`, `clientHeight` and `devicePixelRatio` stubbed; and `createChart` returns before a deferred `load()` resolves.
- [ ] A test of the non-zero path (sizes stubbed with `Object.defineProperty` on `clientWidth`/`clientHeight`) asserts the hook is called once after `load()` resolves.
- [ ] A test with a rejecting hook asserts `console.error('wasmchart:', err)` and nothing throws.
- [ ] The changeset exists and names both published packages.
- [ ] `pnpm build`, `pnpm test`, `pnpm check:ssr` still pass (importing the package on the server is still safe).
- [ ] `scripts/check-core-deps.sh` still passes (web-sys only in render/wasm).

## Testing
Vitest with happy-dom (per-file docblock) for the sync behaviour. Playwright for pixels, in the four projects of WART-10's config (T1); `firefox` and `webkit` jobs are non-gating until WART-51 (X13), but the spec is expected to pass there too.

## Definition of done
- [ ] Acceptance criteria pass in CI.
- [ ] After `pnpm build`, `pnpm --filter wasmchart-playground dev` shows a white 600×300 canvas. No image: paste the Playwright pixel readout (backing size and rgba values at both DPRs) into the PR body.
- [ ] PR opened from the branch Linear names for this issue (`gitBranchName`) and squash-merged once all required checks are green; no PR waits for the owner (D16).

## Decisions
- Q: Same `createChart` in both packages? → A: Yes, identical API. (repo: docs/decisions.md D2)
- Q: Must import stay server-safe? → A: Yes; no `window`/`document` at import. (repo: docs/decisions.md D10)
- Q: One wasm instance per page? → A: Yes, via the WART-5 loader. (repo: docs/decisions.md D9)
- Q: Which package do examples lead with? → A: `@wasmchart/canvas`. (repo: docs/decisions.md D8)
- Q: What is "the theme background"? → A: The light preset (default when `theme` is omitted) background `#ffffff`. (repo: docs/decisions.md P6, P7)
- Q: Shape of the shared createChart and its hook? → A: `createChartFactory<E>({ loader, makeRenderer })`; hook may be async, returns `void | Promise<void>`; WART-36 may extend. (author)
- Q: Which Playwright config and server? → A: WART-10's single root config (T1); this ticket adds only a playground `webServer` entry with `reuseExistingServer: !process.env.CI`; run `pnpm build` first; the spec runs in all four projects; hence WART-10 is added to `depends-on`. (author; repo: docs/decisions.md T1)
- Q: 0×0 element: call `load()`? Re-render later? → A: Call `load()`, skip the hook and render, never re-render in this ticket. (junior default)
- Q: Guard for non-DOM environments? → A: `typeof HTMLElement !== 'undefined' && el instanceof HTMLElement`, else the TypeError; cross-realm elements unsupported. (junior default)
- Q: Which pixels, and colours at DPR 2 too? → A: `floor(w/2), floor(h/2)` and (1,1), colours checked at both DPRs. (junior default)
- Q: Where do DOM unit tests live? → A: `packages/api/tests/create-chart.test.ts` with a happy-dom docblock; root config untouched. (junior default; repo: docs/decisions.md X12)
- Q: Versions and changeset? → A: Latest stable pinned exactly (C4). A changeset is required (X12), which overrides the round-1 "no changeset" guess. (repo: docs/decisions.md C4, X12)
- Q: Size used by `render`, and the null-context error? → A: Live canvas dimensions; `JsError("wasmchart: could not get a 2d context")`, not tested. (junior default)
- Q: Is the async failure path tested? → A: Yes, a rejecting fake loader and a `console.error` assertion. (junior default)
- Q: Wall-clock limits in tests? → A: None; `expect.poll` with the default timeout. (repo: docs/decisions.md X5)
- Q: Branch, commits, versions? → A: C1, C2, C4. (repo: docs/decisions.md C1, C2, C4)
- Q: Round 1 assumptions (loader returns the glue exports incl. `Handle`; canvas appended without clearing `el`; spec unread; container exactly 600×300; separate feature builds; `rgba(255,255,255,1)`; build before the screenshot)? → A: Correct as stated. (author)
- Q: How is the "screenshot in the PR" delivered? → A: No image; paste the Playwright pixel readout into the PR body. (author)
- Q: What counts as 0×0? → A: Either backing-store dimension 0 after rounding; `load()` still called. (junior default)
- Q: Unit tests for the non-zero path and a rejecting hook? → A: Yes, with sizes stubbed via `Object.defineProperty`. (junior default)
- Q: Who creates the playground's `package.json`, `vite.config.ts` and `src/main.ts`? → A: This ticket, with `optimizeDeps.exclude` already set. (author)
- Q: Which ticket does the gpu skip link? → A: WART-9; the skip stays, the PR notes WART-9 should replace it. (junior default)
- Q: Round 2 assumptions (WART-5/WART-10 merged first; `createChart` and `type Chart` exported; empty `Chart` interface with a targeted lint disable if needed; whichever web-sys fillStyle setter exists; no new Rust test; DPR read once; no favicon needed)? → A: Correct; the export check list is updated accordingly. (author)
- Q: Where do the pixel-reading helpers live? → A: `tests/browser/helpers/pixels.ts` with `readPixel(page, selector, x, y)` and `centrePixel(page, selector)`, created here and used by `canvas-clear.spec.ts`. (author)
- Q: Expected backing size if the container changes? → A: Computed from `#chart`'s `clientWidth`/`clientHeight` × `devicePixelRatio`, rounded; comment notes WART-9 may resize the container. (author)
- Q: What else do the unit tests check? → A: Canvas style `display:block; width:100%; height:100%`; backing size `Math.round(clientWidth × dpr)` × `Math.round(clientHeight × dpr)` with stubbed sizes and DPR; `createChart` returns before a deferred `load()` resolves. (junior default)
- Q: What else does the rejecting-loader test check, and how is `console.error` handled? → A: `createChart` returns a `Chart` and the canvas is still appended; `vi.spyOn(console, 'error').mockImplementation(() => {})`, restored afterwards. (junior default)
- Q: Who merges, and how? → A: The implementer opens a PR from the Linear branch and squash-merges it on green; the owner may review after merge. (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (repo: docs/decisions.md D12)

## Notes
- Plan: "Developer API" (`createChart` returns at once and draws when wasm is ready) and "Pipeline" (renderers only draw).
- WART-28 later changes this ticket's playground page and tests to its build sequence (X3: element check, registry check, then wasm). Those edits are expected and are WART-28's to make; this ticket's behaviour must not block them.

## Grooming log

### Round 1
- B1 createChart factory shape → `createChartFactory<E>({ loader, makeRenderer })`, async hook allowed. (author)
- B2 Playwright config/server → extend existing config, `webServer` + `reuseExistingServer: !CI`, build first, all projects. (author)
- C1 0×0 → call `load()`, skip render, no re-render. (junior default)
- C2 non-DOM guard → `typeof HTMLElement` check, TypeError. (junior default)
- C3 pixels → centre `floor(w/2),floor(h/2)` and (1,1), both DPRs. (junior default)
- C4 DOM test location → `packages/api/tests/`, happy-dom docblock. (junior default, X12)
- C5 versions/changeset → pinned latest; changeset required per X12. (repo C4, X12)
- C6 render size and error → live dimensions; fixed untested message. (junior default)
- C7 failure-path test → added. (junior default)
- Post-round: aligned with T1 (single config from WART-10, depends-on WART-10), X5, X12; Note added for X3. (repo)
- Assumptions → confirmed. (author)

### Round 2
- B1 screenshot delivery → no image; Playwright pixel readout in the PR body. (author)
- C1 zero size → either dimension 0. (junior default)
- C2 extra unit tests → non-zero path and rejecting hook added. (junior default)
- C3 playground files → WART-8 creates package.json, vite.config.ts (optimizeDeps.exclude), src/main.ts. (author)
- C4 gpu skip link → WART-9; skip stays. (junior default)
- Assumptions → confirmed; check-dist export list extended. (author)

### Round 3
- C1 pixel helpers → `tests/browser/helpers/pixels.ts` (`readPixel`, `centrePixel`) created here. (author)
- C2 expected backing size → computed from `#chart` client size × DPR, rounded, with a comment about WART-9. (author)
- C3 extra unit checks → canvas style, stubbed backing-size formula, `createChart` returns before deferred `load()`. (junior default)
- C4 rejecting-loader test → returns a `Chart`, canvas appended; `console.error` spied and restored. (junior default)

### Round 4

READY. No questions.
