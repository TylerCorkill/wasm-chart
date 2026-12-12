---
id: WART-42
title: Build the `<wasm-chart>` custom element, defineElement and the auto entry
status: ready
groomed: 2026-12-11, 8 rounds
tracker: https://linear.app/theboiler/issue/WART-42
depends-on: [WART-3, WART-5, WART-9, WART-10, WART-27, WART-28, WART-30, WART-34, WART-36, WART-37, WART-38, WART-39, WART-56]
---

## Why
`createChart` covers plain JS; every framework and plain HTML pages need a tag instead. One custom element reaches React, Vue, Svelte, Angular and a CDN page without wrappers. Done when `<wasm-chart>` draws, updates, fires events and cleans up in Chrome, Firefox and WebKit, and one script tag from a CDN gives a working chart.

## Scope
**In scope**
- `packages/api/src/element.ts` (new): `defineElement(name?)`, which creates the element class lazily (so nothing references `HTMLElement` at import, D10).
- Package entries in both `packages/canvas` and `packages/gpu`:
  - `@wasmchart/<pkg>/element` — side effect: `defineElement()`.
  - `@wasmchart/<pkg>/auto` — side effects: `register(line, histogram)` then `defineElement()`; no exports.
  - `auto.js` at the **package root**: a one-line ESM file `export * from './dist/auto.js';` (empty re-export, keeps the side effects) so `https://cdn.jsdelivr.net/npm/@wasmchart/canvas/auto.js` resolves; the wasm is found by WART-5's default URL relative to the `dist/` chunk. Loaded with `<script type="module">`.
  - `package.json` `exports` for `./element`, `./auto`, `./auto.js`; `sideEffects` lists only the element and auto files (WART-3).
  - Each package's entry passes its package id (`'canvas'` / `'gpu'`) to the shared code (a constant in its own entry file).
- Main entry: `defineElement` and the `WasmChartElement` type (type-only export). The element logic lives in shared `packages/api`; each package's `element` and `auto` entries are thin files passing their package id. The id is one constant per package (`PKG_ID` in `packages/<pkg>/src/pkg-id.ts`), imported by the main entry (whose `defineElement` binds it), `element` and `auto`, so a manual `defineElement()` followed by `import '@wasmchart/<pkg>/element'` from the same package never warns. (junior default, round 4)
- `packages/conformance/scripts/static-server.mjs`: a small Node static server (no dependencies) serving extracted `pnpm pack` tarballs at `/npm/@wasmchart/<pkg>/` with `application/wasm` for `.wasm`. CLI: `node static-server.mjs --root <dir>`; port from env `WASMCHART_STATIC_PORT`, default **4180** (not 4173, which Vite/VitePress preview use by default, e.g. WART-53). It serves files under `<dir>` as-is: `npm/@wasmchart/canvas/` and `npm/@wasmchart/gpu/` (extracted `package/` contents), plus `index.html` and `index-gpu.html` at `/` and `/index-gpu.html`. No CORS headers (same origin). WART-48 may reuse it. (junior default, round 2)
- `packages/conformance/page/element.html` and `packages/conformance/page/element-memory.html` (new, this ticket): X15 fixture pages for the element specs and the memory test, served by WART-56's Vite server on port 4174 (test glue through the existing alias). (author, round 5)
- `packages/conformance/scripts/prepare-static.mjs`: assumes `pnpm build` has run (exits 1 with `run pnpm build first` if `packages/<pkg>/dist/auto.js` is missing for either package; round 5); runs `pnpm pack` for both packages, extracts the tarballs into `.static/npm/@wasmchart/<pkg>/`, and copies the committed pages `packages/conformance/static/index.html` and `index-gpu.html` into `.static/`. `.static/` is git-ignored. The root Playwright config's `webServer` entry (T1) runs `node packages/conformance/scripts/prepare-static.mjs && node packages/conformance/scripts/static-server.mjs --root .static` with `url: http://localhost:4180/`. In CI, `pnpm build` runs before Playwright as for every browser job. (junior default, round 2)
- Warning W060 (X1 range) in `docs/warnings.md`.

**Out of scope**
- Framework wrappers (D14) and smoke apps (WART-48–50).
- Shadow DOM, `::part`, observed attributes.
- ARIA on the host element (WART-41 labels the canvas).
- Server rendering of the element (D10).

## Behaviour
**Properties** (JS properties, not attributes):
- `spec: ChartSpec | null` — the first non-null value while connected creates the chart with `createChart(this, spec)`. `null` destroys the chart (remembered data is kept). The getter returns the last object set, by identity (not the copy with remembered data injected), or `null`. (junior default, round 3)
- **Using the handle** (author, round 3): the element uses the handle as soon as `createChart` returns (`el.chart` is non-null from then on) and, for every later spec change, **always** calls `replaceSpec`. It never destroys or recreates the chart because of a spec change before the first build: WART-36 stores a pending spec before the first build and validates it then. The element has no "is built" flag of its own. The element never calls `init()`; `createChart` triggers WART-5's lazy default load.
- **Setting `spec` replaces the whole spec** (A5): keys left out return to defaults, because frameworks pass a complete spec every render. The element never calls `update(partial)`. It calls WART-36's internal `replaceSpec(fullSpec)` on the handle (the symbol-keyed internal method WART-36 provides), which computes `firstAffectedStage(previousSpec, newSpec)` and calls `apply_spec(slotted, from)` (or rebuilds for a type change):
  1. **Equal spec is a no-op** (A5): no stage and no render.
  2. **Earliest affected stage only** (A5): data unchanged → ingest and transform skipped; only layout keys changed → starts at layout; type change → rebuilt.
  3. **Data by identity** (A5, WART-36 rule): everything under `data` (typed arrays, `Date[]`, row-object arrays) is compared by identity, never deep-compared or re-copied. Mutating in place is not detected (documented: keep the same instance when unchanged, pass a new one for new data, never mutate in place).
- **Errors** (X3): the setter throws synchronously **only when WART-36's `replaceSpec` (or `createChart`) throws**: an unregistered type at any time, a destroyed chart, and, once the first build has run, an invalid spec (`ChartSpecError`), leaving the previous spec and chart untouched. Before the first build, WART-36 just stores the pending spec; content errors then surface at build through `console.error('wasmchart:', err)`. While disconnected, the spec is only stored. (author, round 3)
- `data: Record<string, DataInput> | null`:
  - The setter merges per id into the element's remembered map and calls `chart.setData(id, columns)` for the ids passed (line: series ids; histogram: `'data'`). With a built chart, the setter first checks every passed id against the current spec; if any is unknown it throws `ChartSpecError` (WART-36's unknown-id error) **before** any merge or `setData`, so neither the remembered map, the getter's value nor the chart changes (atomic, like the spec setter, X3). Without a chart, entries are only remembered. (junior default, round 2)
  - The getter returns the last object set (or `null`), while the internal remembered map accumulates across sets: after `el.data = {a}` then `el.data = {b}`, the getter returns `{b}` and both `a` and `b` stay remembered and applied. `el.data = null` clears the remembered map; the chart keeps what it has. (junior default, round 3)
  - **Survives spec replacement** (A5): for each remembered id that the new spec does not carry data for, the remembered columns are applied; if the new spec carries data for that id (at creation or replacement), the spec wins and that entry is dropped, **only after** the `replaceSpec`/`createChart` call succeeds; a failed call leaves the remembered map unchanged (round 6). Ids not in the new spec stay remembered but unused. **Mechanism** (author, round 3): before calling `replaceSpec` (or `createChart` after `spec = null` / reconnect), the element builds a shallow copy of the new spec and injects the remembered columns objects, **by identity**, as the `data` of every series (or the histogram's top-level `data`) that the spec leaves without data. Because WART-36 compares data by identity and the same objects are already ingested, a replacement that only drops `data` keeps `ingest` +0; no `setData` call is made. The copy never mutates the caller's spec: the top-level object, the `series` array and every series object that gets data injected are copied. Series without an `id`, or with a duplicate id, are never matched; remembered entries matching nothing stay remembered. (junior default, round 4) Remembered data is reapplied after a type-change rebuild and after `spec = null` then a new spec, **only for ids that exist in the new spec**; the others are skipped silently (no throw, no warning) and stay remembered. (junior default; round 2)
- `chart: Chart | null` (read-only): the latest handle; `null` until created.
- Properties set before upgrade are picked up (delete own property, re-assign through the setter) for `spec` and `data`.

**Lifecycle**
- The element subscribes with WART-38's `chart.on('hover'|'leave'|'click', fn)` on each (re)creation and calls the returned unsubscribe functions on destroy. Spec replacement uses `chart[Symbol.for('wasmchart.internal')].replaceSpec(fullSpec)` (WART-36); tests use `chart[Symbol.for('wasmchart.test')]` (`counters()`, `whenRendered()`, `svg()`).
- `connectedCallback`: create the chart if `spec` is set. If that first creation throws (e.g. unregistered type), `connectedCallback` does not catch it; `el.chart` stays `null`, the `spec` getter returns the new object, and the next connect retries. (junior default, round 6) `disconnectedCallback`: `chart.destroy()`; spec and remembered data stay, so re-inserting recreates the chart. A DOM move (disconnect then connect in the same task) destroys and recreates; no debouncing.
- Layout: one `<style data-wasmchart-element="<name>">` with `:where(<name>){display:block;position:relative}` inserted into `document.head` per defined name, at `defineElement` time. No shadow DOM.

**Events** — the element subscribes to the handle on each (re)creation and unsubscribes on destroy; handle events re-fire as `CustomEvent`s, `bubbles: true`, `composed: false`, `detail` = the handle's event object unmodified:
| Handle event | DOM event | `detail` |
|---|---|---|
| `hover` | `chart-hover` | `ChartPointerEvent` (WART-38) |
| `leave` | `chart-leave` | `ChartLeaveEvent` |
| `click` | `chart-click` | `ChartPointerEvent` |

**`defineElement(name = 'wasm-chart')`**
- Without `customElements` (server): silent no-op.
- `Symbol.for('wasmchart.elements')` is a global `Map<name, { pkg, warned }>`. A name defined by a foreign library (found in `customElements` but not in the map) is recorded as `{ pkg: undefined }`, which never matches a wasmchart package id. The `warned` flag is in addition to `warnPage`'s per-page dedup (WART-39), and is set **only after `warnPage` actually printed** (not while warnings are disabled, matching WART-39's rule that a suppressed line is not recorded). (author, round 4)
- Name free → define a fresh subclass and record `{ pkg }`.
- Name defined by the same package id (e.g. a second copy of `@wasmchart/canvas`) → silent no-op.
- Defined by anything else (the other wasmchart package or another library) → skip and, once per name, `warnPage('W060', '<name> is already defined (is another wasmchart package loaded?). Use defineElement("other-name") to register under another tag.')` (X1, D22). The `/element` and `auto` entries call `defineElement()` at import, before any `init` can run, so import-time W060 cannot be silenced by `init({ warnings: false })`; the only way to avoid it is not to import a second package's `/element`/`auto` entry and to call `defineElement("other-name")` yourself instead (documented in TSDoc and the README). A later manual `defineElement` call made after `init({ warnings: false })` is silenced. (author, round 4)

## API
```ts
export interface WasmChartElement extends HTMLElement {
  /** Replaces the whole spec. Equal spec = no-op; only the earliest affected stage re-runs.
   *  Data is compared by identity: keep the same instance when unchanged, pass a new one for new data, never mutate in place. */
  spec: ChartSpec | null;
  /** Per-id data via setData; kept across spec replacement unless the new spec carries data for that id. */
  data: Record<string, DataInput> | null;
  readonly chart: Chart | null;
  addEventListener<K extends keyof WasmChartEventMap>(type: K, listener: (ev: WasmChartEventMap[K]) => void, options?: boolean | AddEventListenerOptions): void;
  removeEventListener<K extends keyof WasmChartEventMap>(type: K, listener: (ev: WasmChartEventMap[K]) => void, options?: boolean | EventListenerOptions): void;
}
export interface WasmChartEventMap { 'chart-hover': CustomEvent<ChartPointerEvent>; 'chart-leave': CustomEvent<ChartLeaveEvent>; 'chart-click': CustomEvent<ChartPointerEvent> }
export function defineElement(name?: string): void;
declare global { interface HTMLElementTagNameMap { 'wasm-chart': WasmChartElement } }
```
Only the default tag is typed. Trimming: the element references no chart; `auto` references all charts on purpose.

## Acceptance criteria
Tests run on the X15 fixture page (WART-56: `packages/conformance/page/`, whose Vite `resolve.alias` maps each package's glue to `packages/conformance/wasm/<pkg>.test.js`; the page then calls `init({ wasm: <url of <pkg>.test.wasm> })`; a release glue is never paired with a test wasm) (X7, X15) before creating elements; fixtures from `tests/fixtures/gen.ts` (X11).
- [ ] Playwright (`chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit`; canvas and gpu): `<wasm-chart style="height:320px">` + `el.spec = histogramSpec` draws (non-background pixel at the plot centre).
- [ ] `el.data = { api: cols }` leaves `counters().parse` unchanged (hook via `el.chart[Symbol.for('wasmchart.test')]`).
- [ ] Hover fires `chart-hover` with `detail.index`; leaving fires `chart-leave`; clicking fires `chart-click`; all bubble to `document`.
- [ ] `el.remove()` drops `liveHandles` by 1; re-appending recreates the chart.
- [ ] Spec set before `customElements.define` is applied after upgrade.
- [ ] Invalid spec on a built element (after `whenRendered()`) throws `ChartSpecError` and `el.chart.toSVG()` is unchanged; an invalid spec set before the first build does not throw and `el.chart` stays the same object (no recreate); an unregistered type throws synchronously in both connected states (before and after the first build). While disconnected or with no chart, the element does no registry check of its own: setting the spec only stores it, and the error surfaces at connect. (round 6)
- [ ] Replace semantics: after `{…, curve: 'step'}`, setting the same spec without `curve` gives the `linear` curve (`toSVG()` equals the snapshot of the spec without `curve`).
- [ ] A5(1): a structurally equal new object (same data instances) changes no counter, including `render`.
- [ ] A5(1): only `title` changed → `layout` +1, `ingest`/`transform` +0 (line and histogram fixtures); only `y.scale` → `ingest`/`transform` +0 (line fixture); `bins` changed → `transform` +1, `ingest` +0 (histogram fixture). Fixtures from `tests/fixtures/gen.ts`. (round 2: junior default)
- [ ] `el.data = { api: cols, nope: cols }` on a built line chart throws `ChartSpecError`, and afterwards `el.data` and `toSVG()` are unchanged.
- [ ] After `el.data = { api: cols2 }` and a type change to a histogram spec, no error is thrown (the `api` entry is skipped).
- [ ] A5(2): same `Float64Array` instance → `ingest` +0; new instance with equal contents → +1; in-place mutation then reassigning the spec → +0.
- [ ] A5(3): after `el.data = { api: cols2 }`, (a) a new spec whose `api` series has no data keeps `cols2` (`toSVG()` matches) with `ingest` +0; (b) a new spec carrying a new `api` data instance draws it, and a later spec without `api` data then uses the spec defaults (entry dropped).
- [ ] Loading the canvas and gpu element entries on one page (on the X15 fixture page, dynamic `import()` of both `/element` entries, then `init` per package with its test wasm) logs one `[wasmchart W060]` warning and the page works with the first package; `defineElement('wasm-chart-gpu')` from the second package then works; loading the same package's entry twice logs nothing.
- [ ] `index.html` loading `/npm/@wasmchart/canvas/auto.js` from `static-server.mjs` (extracted tarball) draws a histogram with no other script; same for gpu (`index-gpu.html`). This is deliberately the **release** build (release glue + release wasm via WART-5's default URL, no X15 alias, no hooks): the page holds `<wasm-chart style="height:320px">` and an inline module script setting `el.spec = { type: 'histogram', data: { values: new Float64Array([1,2,2,3,3,3,4,4,5]) } }`; "draws" = the same non-background-pixel check at the plot centre. (junior default, round 2)
- [ ] `pnpm pack` of both packages contains root `auto.js` and `exports` for `./element`, `./auto`, `./auto.js`.
- [ ] Node test: importing the main, `element` and `auto` entries of both packed packages throws nothing.
  Both checks are the Vitest file `packages/conformance/tests/pack.test.ts`, reading the extracted packages in `.static/` (from `prepare-static.mjs`), run in WART-10's unit-test CI job after the build. (author, round 5)
- [ ] Playwright (`chromium-webgl2`, canvas test wasm): on the X15 fixture page `packages/conformance/page/element-memory.html` (test glue through the existing alias, so the X7 hooks work; served by the existing 4174 `webServer`) with a line chart, where a data update = a new same-length 10,000-point `Float64Array` set through `el.data`, a resize = alternating `el.style.width` between 600px and 400px, and a hover = `page.mouse.move` to a point in the plot, each step followed by `whenRendered()`, and `byteLength` read after `whenRendered()` both times: after 100 data updates, 2 resizes and 20 hovers as warm-up, a further 1,000 data updates, 20 resizes and 200 hovers leave `WebAssembly.Memory.buffer.byteLength` exactly unchanged; after `el.remove()`, `liveHandles === 0`.
- [ ] `docs/warnings.md` lists W060 in the X1 table format.
- [ ] Vitest (`Symbol.for('wasmchart.elements')` logic): with no `init` before import, a conflicting definition prints one W060; with warnings disabled, a conflicting `defineElement` prints nothing and leaves `warned` false, so a later conflicting call with warnings enabled prints once.

## Testing
Playwright specs in `packages/conformance/tests/element/` through the root config (T1), parametrised over package; counter-based tests run in the Chromium projects only. The playground (WART-9) gets an "element" page as a manual demo only (release glue, no gating test). (author, round 4) The auto-page check is `packages/conformance/tests/element/auto.spec.ts`, using absolute URLs `http://localhost:4180/index.html` and `/index-gpu.html`; it runs in all four projects, firefox and webkit non-gating as for other specs (X13) but expected to pass. (junior default, round 4) Vitest for the `Symbol.for('wasmchart.elements')` logic in `packages/api/tests/` (X12).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] TSDoc on the element and `defineElement`
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Tag name? → A: `<wasm-chart>` placeholder (repo: docs/decisions.md D3)
- Q: Which browsers? → A: T1 projects, incl. Firefox and WebKit (repo: docs/decisions.md D5, T1)
- Q: Framework wrappers? → A: not in the MVP (repo: docs/decisions.md D14)
- Q: Server import? → A: safe; class created lazily, `defineElement` no-op without `customElements` (repo: docs/decisions.md D10; junior default)
- Q: Replace or merge for `el.spec`? → A: replace; through the handle's full-spec hook, not `update(partial)` (author; repo: docs/decisions.md A5)
- Q: What re-runs on `el.spec`; data comparison; `el.data` after replacement? → A: A5 (1)–(3) (repo: docs/decisions.md A5)
- Q: Test wasm and hooks? → A: X15 fixture page with the glue alias, then `init({ wasm: <pkg>.test.wasm })`; hook via `el.chart` (repo: docs/decisions.md X7)
- Q: Warning? → A: W060 via `warnPage` (repo: docs/decisions.md X1, D22); not silenceable at import (author, round 4)
- Q: Errors from the setter? → A: only when WART-36's `replaceSpec`/`createChart` throws; content errors before the first build reported at build per X3 (author, round 3; repo: docs/decisions.md X3)
- Q: `auto.js` layout? → A: root re-export of `./dist/auto.js`, module script, wasm via WART-5 default URL (junior default)
- Q: Same-package detection? → A: package id constant from each entry; same id → silent no-op (junior default)
- Q: `data` getter/setter details? → A: as in Behaviour (junior default)
- Q: Memory criterion? → A: Chromium CI test, warm-up as stated, exact `byteLength` equality (junior default)
- Q: Event typing; stylesheet key; static server? → A: overloads + tag map; `data-wasmchart-element`; Node script reused by WART-48 (junior default)
- Q: Changeset? → A: one `minor` naming canvas and gpu (repo: docs/decisions.md X12)
- Q: Where does the test wasm come from? → A: WART-56's `pnpm build:wasm:test` / CI `test-wasm` artifact (repo: docs/decisions.md X15)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: Shadow DOM, attributes, event options? → A: none; none; `bubbles: true`, `composed: false` (author)
- Q: Static server port, CLI, pack step, pages, CORS? → A: port 4180 via `WASMCHART_STATIC_PORT`, `--root <dir>`, `prepare-static.mjs` packs and extracts in the `webServer` command after `pnpm build`, serves the auto pages, no CORS (junior default, round 2; port changed from 4173 to avoid VitePress/Vite preview's default)
- Q: The auto.js page? → A: release build on purpose, inline small `Float64Array` histogram, same pixel check, no hooks (junior default, round 2)
- Q: `el.data` with an unknown id? → A: validate all ids first; throw before any change (junior default, round 2)
- Q: Memory criterion workload? → A: 10k-point `Float64Array`s via `el.data`, `style.width` resizes, `page.mouse.move` hovers, measured after `whenRendered()` (junior default, round 2)
- Q: Fixtures for the A5(1) criteria? → A: `y.scale` on line, `bins` on histogram, `title` on both (junior default, round 2)
- Q: Remembered ids missing from a new type's spec? → A: skipped silently, kept remembered (junior default, round 2)
- Q: When is the chart "built"; what happens to a spec set before the first build? → A: handle used as soon as `createChart` returns; always `replaceSpec`; WART-36 holds the pending spec; never destroy/recreate for a spec change; throws only when `replaceSpec` throws (author, round 3)
- Q: How is remembered data reapplied with `ingest` +0? → A: inject remembered columns by identity into a shallow spec copy before `replaceSpec`/`createChart` (author, round 3)
- Q: `spec` getter? → A: last object set, by identity (junior default, round 3)
- Q: `data` getter vs remembered map? → A: getter = last object; map accumulates until `null` (junior default, round 3)
- Q: Does the element call `init`? → A: no; `createChart` triggers WART-5's lazy load (junior default, round 3)
- Q: Two-package test setup? → A: dynamic `import()` of both element entries on the X15 page, `init` per package (junior default, round 3)
- Q: Which page runs the 10k-point memory test? → A: X15 fixture page `element-memory.html`; playground "element" page is a manual demo (author, round 4)
- Q: Can W060 be silenced at import; when is `warned` set? → A: no; `warned` only after `warnPage` printed; avoid via own `defineElement("other-name")` (author, round 4)
- Q: Package id binding? → A: one `PKG_ID` constant per package for main, `element`, `auto` (junior default, round 4)
- Q: Auto-page spec, projects, URL? → A: `tests/element/auto.spec.ts`, absolute 4180 URLs, all four projects (junior default, round 4)
- Q: Id-less series and copying? → A: copy, never mutate; id-less/duplicate ids never matched (junior default, round 4)
- Q: Which pages serve the element specs? → A: this ticket adds `page/element.html` and `page/element-memory.html`, served on 4174 by WART-56's server (author, round 5)
- Q: Where do the pack and Node import checks live? → A: `packages/conformance/tests/pack.test.ts`, reading `.static/`, in the unit-test CI job after the build (author, round 5)
- Q: `prepare-static.mjs` without a build? → A: exit 1 with `run pnpm build first` if `dist/auto.js` is missing (author, round 5)
- Q: Registry check while disconnected or with no chart? → A: none; value stored, error at connect; "both states" = the two connected states (junior default, round 6)
- Q: Failed first creation? → A: `chart` stays null, getter returns the new object, next connect retries, not caught (junior default, round 6)
- Q: When are remembered entries dropped? → A: only after the call succeeds (junior default, round 6)
- Q: Import-time work? → A: pure registration; if not, fix in shared code and note in PR (junior default, round 6)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)
- Q: A structurally equal spec arrives that carries data for an id whose data was later replaced through `el.data`. Is it a no-op, or does the spec win? → A: the spec wins. `replaceSpec` compares against the last spec set, so it is a no-op there. The element, having dropped the remembered entry, then calls `chart.setData(id, <spec data for id>)` itself, so the chart shows the spec data again (`ingest` +1). No new acceptance criterion; the existing A5(3)(b) case covers it. (junior default, round 7, made consistent with A5(1))

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Import-time work in the `element` and `auto` entries is pure registration (`register`, `defineElement`); anything else found there is fixed in the shared code and noted in the PR (round 6).
- Assumed (round 6): `spec = null` with no chart stores the value and never throws; properties set before the element upgrades are applied `spec` first, then `data`; `static-server.mjs` maps `.html`, `.js`/`.mjs`, `.json`, `.css` and `.wasm` (`application/wasm`) MIME types, other files `application/octet-stream`; the `<style>` goes into `document.head` and is skipped if there is no head; W060 is the next free code in the X1 table; the dependencies exist as described.
- Assumed (round 4): WART-36, 38, 39 and 56 exist as described; `el.spec = null` destroys the chart and `el.chart` is then `null`; a spec set while disconnected is only stored; the `data` setter's unknown-id check runs whenever `el.chart` is non-null (WART-36's `setData` throws then too); the Node import test only imports; the `<style>` is skipped if one with the same `data-wasmchart-element` exists.
- `.static/` is in `.gitignore`; `static-server.mjs` returns 404 for missing files and serves no directory listings. Event `detail` is the handle's event object passed by reference. `HTMLElementTagNameMap` augmentation lives in the main entry's `.d.ts`.
- Plan "Developer API · HTML or any framework" and "Front ends" table.

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: missing dependencies → T2
- B2: test hooks and test wasm → X7, X15
- B3: state after a setter throw → junior default (X14); X3
- B4: `auto.js` layout → junior default (X14)
- B5: server safety → D10; junior default (X14)
- B6: same-package detection → junior default (X14)
- B7: memory criterion → junior default (X14)
- B8: `data`/`spec` rules → A5; junior default (X14)
- C1: what `auto` registers → junior default (X14)
- C2: event map typing → junior default (X14)
- C3: custom tag typing → junior default (X14)
- C4: stylesheet key → junior default (X14)
- C5: disconnect/reconnect and async replacement → junior default (X14)
- C6: static server → junior default (X14)
- C7: counters source → X7
- C8: changeset → X12

### Round 2
Verdict: NOT READY (no blocking questions). All answers folded into the body and Decisions:
- C1: static server CLI, port, pack step, pages → junior default, except the default port is 4180 instead of 4173 (author: avoids Vite/VitePress preview's default port)
- C2: auto.js page uses the release build on purpose → junior default
- C3: `el.data` validates all ids before any change → junior default
- C4: memory workload defined → junior default
- C5: fixtures per A5(1) key → junior default
- C6: remembered ids missing from the new spec skipped silently → junior default
- Assumptions made explicit: `on()` subscription and unsubscribe, symbol hooks from WART-36, W060 row appended to WART-39's `docs/warnings.md`, shared `packages/api` code, `warned` flag plus `warnPage` dedup, foreign names `pkg: undefined`, event options

### Round 3
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: element uses the handle immediately and always calls `replaceSpec`; WART-36 stores and later validates the pending spec; setter throws only when `replaceSpec` throws → author override
- B2: remembered columns injected by identity into a spec copy before `replaceSpec`, `ingest` +0 → author (guess)
- C1: `spec` getter returns the last object set → junior default
- C2: `data` getter returns the last object; remembered map accumulates → junior default
- C3: element never calls `init` → junior default
- C4: two-package test via dynamic imports on the X15 page → junior default
- Assumptions made explicit (Notes): `on()` unsubscribe; tag-map augmentation; W060 row; `.static/` ignored; 404s, no listings; `detail` by reference; DOM move recreates

### Round 4
Verdict: NOT READY. Folded:
- B1: memory test on X15 page `element-memory.html`; playground "element" page is a manual demo → author (guess)
- B2: `warned` set only after a print; import-time W060 not silenceable, "silenced by init" dropped for imports → author (guess)
- C1: one `PKG_ID` per package → junior default
- C2: `tests/element/auto.spec.ts`, absolute URLs, all four projects → junior default
- C3: copy without mutating; id-less series never matched → junior default
- Assumptions made explicit in Notes

### Round 5
Verdict: NOT READY. Folded:
- C1: adds `page/element.html` and `page/element-memory.html` on WART-56's 4174 server → author
- C2: `packages/conformance/tests/pack.test.ts` reads `.static/`, runs in the unit-test job after the build → author
- C3: `prepare-static.mjs` fails with `run pnpm build first` when `dist/auto.js` is missing → author

### Round 6
Verdict: NOT READY. Folded (all junior defaults):
- C1: no element-side registry check; error at connect; criterion's "both states" = the two connected states
- C2: failed first creation leaves `chart` null, getter returns the new object, next connect retries, not caught
- C3: remembered entries dropped only after success
- C4: import-time work is pure registration; otherwise fixed in shared code, noted in PR
- Assumptions made explicit in Notes

### Round 7
- C1: equal spec after `el.data` override: `replaceSpec` is a no-op, and the element re-applies the spec data via `setData` for each dropped id. Answered by the junior default, adjusted for A5(1).
- Assumptions: they match the existing Notes and need no change.

### Round 8: READY
