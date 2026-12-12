---
id: WART-36
title: Add update (partial merge), setData fast path and destroy
status: ready
groomed: 2026-12-11, 7 rounds
tracker: https://linear.app/theboiler/issue/WART-36
depends-on: [WART-5, WART-10, WART-12, WART-21, WART-27, WART-28, WART-30, WART-34, WART-56]
---

## Why
After WART-30 a chart can be created but not changed or torn down. Real apps stream data, tweak options and unmount views. Without `update`, `setData` and `destroy`, every change means a new chart and a leak. Done when apps can change a live chart cheaply and remove it without leaking JS or wasm memory.

## Scope
**In scope**
- `packages/api/src/handle.ts` (the `Chart` handle returned by `createChart`, WART-28): `update`, `setData`, `destroy`, and a per-chart disposer list.
- `packages/api/src/spec-diff.ts` (new, internal): `mergeSpec`, `firstAffectedStage`.
- Internal full-spec hook for WART-42: `chart[Symbol.for('wasmchart.internal')].replaceSpec(fullSpec)` — same path as `update` but with `next = fullSpec` (no merge). Symbol-keyed, so not in `.d.ts` and ignored by the parity test (X7).
- `crates/wasmchart-wasm` `Handle` (the trait-object handle kept after build, WART-28): `apply_spec(spec: JsValue, from: u8)`, `replace_dataset(slot: u32, ds: DataSetHandle)`, `to_svg() -> String` (Rust SVG renderer from WART-21, used by the test hook; WART-39 makes it public), and `free()` (wasm-bindgen default). No per-chart exports are added.
- `crates/wasmchart-core`: re-entering the pipeline at a given stage, keeping earlier stages' results (stored spec, `DataSet`s, derived data, scales, layout).
- Test hooks (X7):
  - Behind WART-56's `fixtures` cargo feature on `wasmchart-wasm` (X15; there is no `test-hooks` feature), the export `#[cfg(feature = "fixtures")] fixture_debug_counters() -> { parse, ingest, transform, layout, marks, render, liveHandles }`. The test wasm (`packages/conformance/wasm/<pkg>.test.wasm` + `.test.js`) comes from WART-56's `pnpm build:wasm:test` and the CI `test-wasm` artifact; this ticket adds no build script. Release wasm never has the export: WART-56's `check-no-fixtures` fails on any `fixture_` export in `dist/*.wasm`.
  - TS: `chart[Symbol.for('wasmchart.test')]` returns `{ counters(), whenRendered(), svg() }` (X7). Not in any `.d.ts` or api-extractor report. The hook is defined on every Chart in **every build**, release included: `svg()` and `whenRendered()` work everywhere; `counters()` throws `Error('wasmchart: test hooks need the test wasm build')` when the glue has no `fixture_debug_counters` export. (junior default, round 6)

**Out of scope**
- Auto-resize and `resize()` (WART-37) — it pushes its own disposer.
- Events, `on()`, tooltip and its `'none'`-stage DOM handling (WART-38) — they push their own disposers.
- `aria-label` updates (WART-41).
- Public `toSVG`, `backend`, `init` options (WART-39).
- The `<wasm-chart>` element (WART-42), which reuses `apply_spec` and `firstAffectedStage`.
- Releasing wasm memory back to the browser; it keeps its peak size (D9).

## Behaviour
**Stages** (plan pipeline): 2 validate, 3 ingest, 4 transform, 5 scales, 6 layout, 7 marks, 8 render. `Stage` is a `u8` shared by Rust and TS. `apply_spec` is never called with 8; `'none'` and `'rebuild'` are handled in TS.

**Eager stages, coalesced render.** Each `update`/`setData` call runs stages 2–7 (from its entry stage) synchronously inside the call. Only stage 8 (render) is deferred: all calls in one task share one render on the next animation frame. (junior default)

**Counters** (test build only; each goes up once per stage run per call, never per series):
- `parse`: stage 2 ran (on create, on every `update` that isn't `'none'`, on rebuild). Not on `setData`. `apply_spec` always re-runs validation (stage 2) before its entry stage, whatever `from` is, so `parse` rises by exactly 1 on every non-`'none'` `update` (also when `from` is 6 or 7) and by 0 on `setData`. (junior default) Mechanism (junior default, round 6): `setData` calls `apply_spec(slotted, 3)`, which still validates; only the create and `update` paths (and rebuild) increment `parse`, through a `count_parse` flag or a counted wrapper around the same function, while `setData` calls it uncounted.
- `ingest`: stage 3 ran (once per call, however many data objects were re-ingested).
- `transform`, `layout`, `marks`: stages 4, 6, 7 ran. (Stage 5 has no counter.)
- `render`: one painted frame.
- `liveHandles`: page-global count of live Rust `Handle`s: +1 in `Handle::new`, −1 in `Drop`.
- A rebuild increments every counter it runs.

**Data at the boundary (X3).** `extractData` (WART-56) replaces each data object in a spec with a `{ $data: i }` slot. The JS handle keeps, per slot, the user's data object (for identity diffs) and Rust keeps the ingested `DataSet`s. `apply_spec` receives the slotted spec (no column values); Rust validates it against the stored `DataSet`s (WART-12 rules). At stage 3, only data objects whose identity changed are ingested (WART-56 `ingest`) and passed to `replace_dataset(slot, ds)` before `apply_spec`.

**`mergeSpec(current, partial)`**
- Plain objects merge key by key. Arrays (e.g. `series`, `bins.thresholds`) and typed arrays replace the old value whole. A key set to `undefined` is removed (its default applies again). `null` is a plain value, not a removal. (junior default)
- Anything under a `data` key is a leaf: taken whole, never merged into.

**`firstAffectedStage(prev, next): 2|3|4|5|6|7|'none'|'rebuild'`**
- `'rebuild'` when `type` differs.
- `'none'` when structurally equal. Everything under `data` / `series[i].data` (typed arrays, plain arrays, row-object arrays, `Date[]`) is compared **by identity** only; everything else deeply (A5). (junior default for the plain-array case)
- Otherwise the minimum stage over the changed keys that map to a stage row; `'none'` rows (e.g. `tooltip`, `ariaLabel`) never mask a real stage, so `{ title, tooltip }` gives 6. `'none'` is the result only when every changed key is a `'none'` row. (junior default, round 4)
  | Changed key | Stage |
  |---|---|
  | any data object under `data` / `series[i].data` (identity), including the data of an added series | 3 ingest |
  | `series` ids, count or order, `x.field`, `y.field`, `bins` (any sub-key), `y.normalize` | 4 transform |
  | `x.scale`, `y.scale`, `x.utc`, `y.zero` | 5 scales |
  | `title`, `x.label`, `y.label`, `legend`, `x.grid`, `y.grid`, `theme`, `series[i].name` | 6 layout |
  | `curve`, `markers`, `series[i].markers`, `series[i].color` | 7 marks |
  | `tooltip`, `ariaLabel` | `'none'` for the pipeline (no stage runs) |
- A key not in the table → stage 2: a full pass 2–7, with ingest only for data whose identity changed.
- The table lives next to the function, with one unit test per row; a ticket adding spec keys adds rows.

**`onSpecDomChange` hooks.** The JS handle keeps a per-chart list of hooks `(spec: ChartSpec) => void` (empty in this ticket; WART-38 and WART-41 push to it). They are called once after **every successful** `update` and `replaceSpec`, whatever the result of `firstAffectedStage` (`'none'`, any stage 2–7, or `'rebuild'`), and after a successful `setData`, with the merged spec as stored after the call. They are not called when the call throws, and not called for `update`, `setData` or `replaceSpec` before the first build, i.e. while wasm is pending or the element is 0×0 and only the pending spec is stored (round 4: `setData` follows `update`; the first build calls nothing; `createChart` and its callers set their own initial DOM state). They run synchronously, after the stored spec is replaced and before the call returns; an error thrown by a hook is caught and logged with `console.error('wasmchart:', err)` and the remaining hooks still run. (author, round 2; WART-41 relies on this) **Re-entrancy is not supported**: a hook (`onSpecDomChange` or `onCanvasReplaced`) that calls `update`, `setData`, `replaceSpec` or `destroy` on the same chart has undefined behaviour; no guard is added and it is not tested. (author, round 4)

**`update(partial)`**
- `merged = mergeSpec(current, partial)`; `from = firstAffectedStage(current, merged)`; then `'none'` → nothing; number → ingest changed data, `apply_spec(slotted, from)`; `'rebuild'` → see below.
- Validation happens before any state changes. On `ChartSpecError` (path + message from Rust, X3) `update` throws, and the stored spec, Rust chart and canvas stay as they were.
- **Type change** (`partial.type` differs): the partial is taken as the whole new spec (nothing merged from the old one). The new type must be registered (WART-28 error otherwise). The new Rust handle is built first; only on success is the old one freed and the stored spec replaced. Data set earlier with `setData` is not carried over. (author)
  - The new handle draws on a **new canvas element**, because WebGPU and WebGL2 allow one context per canvas. Order: create a new canvas (not yet in the DOM, same CSS size), build the new handle on it, call `set_size` with the **creation-time** CSS size and DPR the chart was built with (stored on the JS handle at `createChart`). This ticket does not depend on WART-37; WART-37's PR switches this path to its `measure()`/`clampDpr`. (author, round 3) On success: insert the new canvas where the old one was, remove the old canvas, cancel any frame pending for the old handle (or retarget it to the new handle) **before** freeing the old handle, free the old handle, replace the stored spec, then run the `onSpecDomChange` hooks. **Render around a rebuild** (junior default, round 5): the rebuild schedules one coalesced rAF render for the new handle (coalesced with any other calls in the same task); pending `whenRendered()` promises resolve after the new handle's first paint; `render` rises by exactly 1. On failure: drop the new canvas and free the new handle if one was made; the old canvas, handle and spec stay. `liveHandles` is therefore unchanged after both a successful and a failed type change. (junior default, round 2)
  - Anything attached to the canvas element itself (WART-38 pointer listeners, WART-40 context-loss listeners, WART-41 `role`/`aria-label`) must be re-attached to the new canvas. The handle keeps a per-chart list of `onCanvasReplaced(newCanvas, oldCanvas)` hooks, empty here, called right after the swap and before the `onSpecDomChange` hooks; later tickets push to it. (author, round 2)
- **Before wasm is ready:** `update` and `setData` only change the stored pending spec and throw nothing for content errors (registry/type errors still throw synchronously, X3). Content errors surface when the first build runs, through `console.error('wasmchart:', err)` like any build error (X3). (junior default)
- **No handle yet because the element is 0×0** (WART-28 step 4.2, build deferred until it has a size): treated like the pending-wasm case. `update` and `setData` only store the spec; the deferred first build uses it. (junior default, round 2)
- **Type change with no handle** (before wasm is ready or while 0×0): the partial (or `replaceSpec`'s full spec) replaces the whole pending spec; an unregistered type still throws synchronously (WART-28); nothing is swapped since no handle or canvas exists. (junior default, round 3)
- **`setData` checks in every state:** an unknown id is checked in TS against the stored (or pending) spec and throws `ChartSpecError` (path `setData("<id>")`) synchronously, also before wasm is ready and while 0×0. Column content errors (lengths, types) are checked in Rust, so in those states they are deferred to the first build like other content errors. (junior default, round 3)
- **Rollback.** Nothing is committed until validation passes: no `replace_dataset` runs before `apply_spec` validation succeeds (Rust validates the slotted spec against the candidate `DataSet`s first, then swaps them in). On a throw the stored spec, the slot map and the stored `DataSet`s are all as before. (author, round 2)
- **Warnings after re-entry.** After every successful `apply_spec`, `replace_dataset` + re-entry, and rebuild, the JS handle drains `h.warnings()` and calls WART-28's `warn(chart, entry)` for each, exactly as after the first build. Dedup is per chart across rebuilds (WART-28). Example: `update({ y: { scale: 'log' } })` on data with a value ≤ 0 emits P12's warning once. No new warning codes are added. (junior default, round 2)

**`replaceSpec(fullSpec)`** (internal, for WART-42): identical to `update` except `merged = fullSpec`; a type change takes `fullSpec` as the new spec.

**`setData(seriesId, columns)`**
- Line: `seriesId` is a series `id`. Histogram: the only id is `'data'` (the spec's top-level `data`), e.g. `setData('data', { values })`.
- Shared data objects: if the named series shares its data object (one `{ $data: i }` slot) with other series, only the named series gets the new data. It is given a new slot of its own; the other series keep the old slot and data. (junior default, round 2)
- `columns`: any `DataInput` WART-56 accepts (typed arrays, `number[]`, `(string|null)[]`, `Date[]`, or row objects).
- Always ingests (an explicit call; even the same typed-array instance is copied again), then runs stages 3–7 with the stored spec. `parse` does not change.
- The JS handle replaces that series' data object in its stored spec with the given `columns` object, so later identity diffs see it. (junior default)
- Validation (WART-12/56 rules): columns not used by the spec are ignored; a missing required column (`x.field`, `y.field`, or `values`) or unequal lengths throw `ChartSpecError`, e.g. `series[1].data.ms: length 99, expected 100`, where "expected" is the length of the first required column. Wrong column types throw WART-56's error with path. NaN is allowed (gaps). Unknown id → `ChartSpecError` path `setData("<id>")`, message `unknown series id`. On a throw the old data and drawing stay. (junior default)
- Empty columns (length 0) are valid and draw an empty series.

**`destroy()`**
- Runs the chart's disposers in reverse order (later tickets push theirs: ResizeObserver, pointer listeners, tooltip node); an error thrown by one disposer is caught and logged with `console.error('wasmchart:', err)`, and the rest still run and `destroy` completes. Then it cancels the pending frame, frees the Rust `Handle` (its `Drop` releases the chart's wgpu surface / canvas context in the gpu package), removes only the DOM nodes the SDK created (never the user's container), and drops all registry references.
- The shared GPU device/context stays (D9).
- Destroy while wasm is still loading: the chart is marked destroyed; when the pending build arrives it is not built (or its handle is freed immediately). (junior default)
- Idempotent. After `destroy`, `update`, `setData` and the internal `replaceSpec` throw `Error('wasmchart: chart has been destroyed')`; `destroy` itself does not. Methods added by later tickets (`resize`, `on`, `toSVG`, …) add the same guard in their own tickets. (scope: junior default, round 3) The test hook is exempt: `counters()` reads the page-global values and `whenRendered()` resolves (X7).

**`whenRendered()`** resolves after the next painted frame; immediately if nothing is pending; immediately on destroy (X7). In a hidden tab it waits for rAF like the render itself.

**Render failure in the coalesced frame** (e.g. a lost GPU device, WART-40): the error is logged with `console.error('wasmchart:', err)`, never thrown (the caller has already returned), and `whenRendered()` still resolves. (junior default, round 2)

**Hook symbols.** `Symbol.for('wasmchart.internal')` and `Symbol.for('wasmchart.test')` are defined on the Chart object with `Object.defineProperty`, non-enumerable. (junior default, round 2)

No new warning codes are added (W080–W089 stay unused); existing Rust warnings are forwarded after re-entry as above.

## API
```ts
// packages/api/src/handle.ts
export interface Chart<S extends ChartSpec = ChartSpec> {
  /** Deep-merges `partial`; arrays and data are replaced whole; `undefined` removes a key.
   *  A `type` change treats `partial` as the whole new spec. */
  update(partial: DeepPartial<S>): void;
  /** Line: series id. Histogram: 'data'. Always re-ingests. */
  setData(seriesId: string, columns: DataInput): void;
  destroy(): void;
}
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends readonly unknown[] | ArrayBufferView ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K] };
// internal: packages/api/src/spec-diff.ts
export function mergeSpec(current: ChartSpec, partial: object): ChartSpec;
export function firstAffectedStage(prev: ChartSpec, next: ChartSpec): 2|3|4|5|6|7|'none'|'rebuild';
```
Changing `type` through `update` needs `S` = the full `ChartSpec` union (the default); a chart typed as a narrow spec can't change type at compile time. (junior default) `DataInput`/`ChartSpec` come from WART-56/WART-12. Not breaking. No per-chart wasm exports; trimming unaffected.

## Acceptance criteria
All browser tests use line charts built from `tests/fixtures/gen.ts` (X11: 640×400, light theme, `TZ=UTC`), running on the X15 fixture page (WART-56: `packages/conformance/page/`, whose Vite `resolve.alias` maps each package's glue to `packages/conformance/wasm/<pkg>.test.js`; the page then calls `init({ wasm: <url of <pkg>.test.wasm> })`; a release glue is never paired with a test wasm) (X7, X15).
- [ ] Vitest: `mergeSpec` cases (objects, arrays, typed arrays, `data` leaves, `undefined` removes, `null` kept); `firstAffectedStage` one test per table row, plus equal → `'none'`, same instance → not 3, new instance equal contents → 3, added series with data → 3, type change → `'rebuild'`, unknown key → 2.
- [ ] Playwright: after create + first render, 100 `setData` calls leave `parse` unchanged and raise `ingest` by 100; after `await whenRendered()` `render` rose by 1.
- [ ] Playwright: `update({ title: 'x' })` raises `layout` by 1 and leaves `ingest`/`transform` unchanged; `update({ y: { scale: 'log' } })` leaves `ingest`/`transform` unchanged; `update({})` changes no counter.
- [ ] Playwright: after `update({ y: { scale: 'log' } })` on a 2-series line chart, hook `svg()` equals the insta snapshot committed for the same spec with `y.scale: 'log'` (snapshot `tests/snapshots/update_log_scale.snap.svg` added in this PR by a test in `crates/wasmchart-render/tests/` using WART-21's `testing` harness, X16; the spec fetches it from WART-56's conformance page server, X15).
- [ ] Playwright: `update({ series: [one] })` on a 3-series chart leaves one series (hook `svg()` has one series path).
- [ ] Playwright: an invalid `update` throws `ChartSpecError` with the expected path, and `svg()` is byte-identical to before.
- [ ] Playwright: type change `update({ type: 'histogram', data: { values } })` produces a histogram; an invalid one throws and the line chart's `svg()` is unchanged; `liveHandles` is unchanged in both cases.
- [ ] Playwright: `setData` length mismatch throws `ChartSpecError` with message `series[1].data.ms: length 99, expected 100`; `setData('nope', …)` throws with path `setData("nope")`; after either, `svg()` is unchanged.
- [ ] Native `cargo test`: histogram handle re-entered at stage 3 with new `values` gives the new bin counts.
- [ ] Playwright (Chromium only, CDP): 100 warm-up then 1,000 create/destroy cycles (each: create the 2-series line chart from `gen.ts` in a 640×400 container attached to the DOM, `await whenRendered()`, then `destroy()`; one container reused, removed at the end of the test) end with `liveHandles === 0`, `WebAssembly.Memory.buffer.byteLength` unchanged across the 1,000 (read from `window.__wasmchartMemory`: the X15 fixture page keeps the exports object from its single `init` call and exposes its `memory` on `window`, so the raw-glue route and the public API share one wasm instance; this PR adds that to the page if missing — author, round 4), and JS heap (`HeapProfiler.collectGarbage` then `Runtime.getHeapUsage`) within 1 MB of the post-warm-up value. For canvas and gpu, in projects `chromium-webgpu` and `chromium-webgl2` (T1). No retries.
- [ ] Playwright: `update`, `setData` and `replaceSpec` after `destroy()` throw the destroyed error; `setData('nope', …)` before wasm is ready throws `ChartSpecError` synchronously; a second `destroy()` does not throw; `counters()` still works.
- [ ] `check-no-fixtures` (WART-56) passes on both release files, i.e. no `fixture_debug_counters` export (X15).
- [ ] Playwright: type change to histogram leaves exactly one `<canvas>` in the container, and it is a different element from the line chart's canvas; after a failed type change the original canvas is still the only one.
- [ ] Playwright: an `onSpecDomChange` hook pushed through the internal symbol is called once after `update({ title: 'x' })` (stage 6), once after `update({ tooltip: … })` (`'none'`), once after a type change, and not after an `update` that throws.
- [ ] Vitest: a disposer that throws does not stop the other disposers or `destroy`.
- [ ] Playwright: `update({ y: { scale: 'log' } })` on data containing 0 logs the P12 warning once (WART-28 `warn`).
- [ ] Playwright: `replaceSpec` with the current spec minus `curve` (previously `'step'`) renders the `linear` curve; with a structurally equal spec changes no counter.

## Testing
- Native `cargo test` in `wasmchart-core` / `wasmchart-wasm`: stage re-entry, histogram stage 3.
- Vitest in `packages/api/tests/` (X12).
- Playwright specs in `packages/conformance/tests/` through the root config (T1), parametrised over package.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] TSDoc on `update`, `setData`, `destroy`
- [ ] One changeset, `minor`, naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Does wasm memory shrink after destroy? → A: No; one instance per page, keeps peak size (repo: docs/decisions.md D9)
- Q: Changeset? → A: one `minor` changeset naming canvas and gpu (repo: docs/decisions.md X12, D7)
- Q: How is `setData` addressed for the histogram? → A: id `'data'` (author)
- Q: How are arrays merged in `update`? → A: replaced whole; `undefined` removes a key; `null` is a value (author; `null`: junior default)
- Q: Which stage does a change re-enter at, and how are data compared? → A: earliest affected stage; equal spec is a no-op; everything under `data` by identity (repo: docs/decisions.md A5; plain arrays: junior default)
- Q: Where does the re-entry hook live? → A: here (`apply_spec`, `replace_dataset`, `firstAffectedStage`), reused by WART-42 (author)
- Q: Test hook shape, `svg()`, counters after destroy, `whenRendered`? → A: per X7; `svg()` calls the Rust `Handle::to_svg` added here (repo: docs/decisions.md X7)
- Q: How does data cross into wasm? → A: `extractData` slots + WART-56 `ingest` + stored DataSets per X3 (repo: docs/decisions.md X3)
- Q: Counter semantics? → A: once per stage run per call; `liveHandles` = live Rust Handles (junior default)
- Q: Eager stages or deferred? → A: stages 3–7 eager per call, only stage 8 coalesced (author override)
- Q: Type change in `update`? → A: partial is the whole new spec; new handle built before the old is freed (author override)
- Q: `update`/`setData`/`destroy` before wasm is ready? → A: change pending spec only; errors at first build via `console.error`; destroy drops the pending build (junior default; X3)
- Q: `setData` validation details and failure? → A: extras ignored, "expected" = first required column's length, NaN allowed, throw keeps old data (junior default)
- Q: Does `setData` update the stored spec? → A: yes, the new data object replaces the old one (junior default)
- Q: Who handles `tooltip`/`ariaLabel` changes? → A: only an empty hook list here; WART-38/41 fill it (junior default)
- Q: When do `onSpecDomChange` hooks run? → A: after every successful `update`/`replaceSpec`/`setData`, whatever the stage (including `'rebuild'`), with the merged spec; never after a throw (author, round 2, for WART-41)
- Q: Type change: same canvas or new? → A: new canvas built off-DOM, swapped in on success, discarded on failure; `onCanvasReplaced` hooks for later tickets (junior default, round 2)
- Q: Who forwards Rust warnings after re-entry? → A: the JS handle drains `h.warnings()` after every successful re-entry and rebuild and calls `warn`; no new codes (junior default, round 2)
- Q: Does `parse` count on every non-'none' update? → A: yes, `apply_spec` always validates first; 0 on `setData` (junior default, round 2)
- Q: `update`/`setData` with no handle because the element is 0×0? → A: only store the spec; a rebuilt handle gets `set_size` with the creation-time size and dpr (junior default, round 2; creation-time: author, round 3)
- Q: `setData` on a series sharing a data slot? → A: only the named series changes; it gets its own slot (junior default, round 2)
- Q: Render failure in the coalesced frame? → A: `console.error('wasmchart:', err)`; `whenRendered()` still resolves (junior default, round 2)
- Q: Rollback on a failed call, disposer errors, hook symbol properties? → A: full rollback, no `replace_dataset` before validation; disposer errors caught and logged; symbols non-enumerable (junior assumptions, confirmed round 2)
- Q: Cleanup for later tickets? → A: per-chart disposer list; GPU release in the Rust Handle's `Drop` (junior default)
- Q: Heap check flaky? → A: numbers as written, no retries; if impossible, D12 (junior default)
- Q: Test feature and test build? → A: WART-56's `fixtures` feature and `pnpm build:wasm:test`; the export is `fixture_debug_counters` (repo: docs/decisions.md X15)
- Q: Test fixtures and wasm? → A: line charts from the shared generator (X11); test wasm and public API on the X15 fixture page (X7, X15); a histogram chart (WART-34 registered on the fixture page) is allowed in the browser specs, used by the type-change criteria; only the stage-3 re-entry test is native-only (author, round 3: the ACs win)
- Q: Warnings? → A: none added; range W080–W089 reserved (repo: docs/decisions.md X1)
- Q: Browser test layout? → A: root Playwright config, projects per T1 (repo: docs/decisions.md T1)
- Q: Is a histogram allowed in browser specs? → A: yes, for the type-change criteria; "native only" is the stage-3 re-entry test (author, round 3)
- Q: Unknown id / bad columns in `setData` before ready or at 0×0? → A: unknown id thrown synchronously in TS in every state; column content errors deferred to first build (junior default, round 3)
- Q: Size/DPR for the type-change handle? → A: creation-time values; no WART-37 dependency; WART-37 switches it to `measure()`/`clampDpr` (author, round 3)
- Q: Type change before ready or at 0×0? → A: replaces the pending spec; unregistered type throws synchronously (junior default, round 3)
- Q: Which methods does the destroyed guard cover? → A: `update`, `setData`, `replaceSpec` here; later tickets guard their own (junior default, round 3)
- Q: Where does the leak test get the `Memory`? → A: the fixture page exposes `memory` from its single `init` on `window` (author, round 4)
- Q: What does each leak cycle do? → A: 2-series 640×400 line, `await whenRendered()`, `destroy()` (junior default, round 4)
- Q: Hooks after `setData` before the first build? → A: no, same as `update` (junior default, round 4)
- Q: Re-entrant hook calls? → A: not supported, not tested, no guard (author, round 4)
- Q: Does `'none'` mask a real stage? → A: no; minimum over stage rows (junior default, round 4)
- Q: What happens to the render around a type-change rebuild? → A: one coalesced rAF render for the new handle; the old handle's pending frame is cancelled or retargeted before it is freed; pending `whenRendered()` resolves after the new handle's first paint; `render` +1 exactly (junior default, round 5)
- Q: How does `setData` validate without counting `parse`? → A: `apply_spec(slotted, 3)` called uncounted; only create/`update`/rebuild count, via a flag or counted wrapper (junior default, round 6)
- Q: Is the test hook present in release builds? → A: yes; `svg()`/`whenRendered()` work, `counters()` throws without `fixture_debug_counters`; not in `.d.ts` (junior default, round 6)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Assumed (round 6): a failed `update` or `setData` leaves any pending frame untouched; `setData` checks the id in TS first, then lengths and types in Rust; `DeepPartial` stays as written, with no special `Date` handling; `destroy` while wasm is still loading is covered by a Vitest case with a mocked pending build.
- WART-37 later moves this ticket's frame scheduling into `packages/api/src/frame.ts` (`scheduleFrame`/`cancelPending`).
- Assumed (round 5): a failed `update` or `setData` schedules nothing and leaves any pending frame as it is; a histogram `setData` with an id other than `'data'` throws `ChartSpecError` at path `setData("<id>")`; the `Stage` TS constants are mirrored from Rust by hand; counter deltas are read on a one-chart page; `whenRendered()` resolves immediately when the only pending work is a deferred first build.
- Assumed (round 4): `Stage` constants 2–7 are defined in Rust and mirrored as TS constants in `spec-diff.ts` (no generated binding); `fixture_debug_counters` are page-global like `liveHandles`, so Playwright reads deltas on a one-chart page; `setData` replaces stored data by reference; `destroy` frees the Handle after the disposers and the cancelled frame; anything else uncovered follows "If something unforeseen comes up" (D12).
- `mergeSpec` does no deep clone of `data` values; only plain objects are merged. A partial whose `type` equals the current type is an ordinary merge. `whenRendered()` with nothing pending resolves in a microtask. The registry references dropped on `destroy` are WART-28's.
- Plan: "Developer API" handle surface; "Data updates re-enter at stage 3 and skip parsing".

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: how SVG tests get SVG → X7 (hook `svg()` via Rust `Handle::to_svg`, added here)
- B2: counter units → junior default (X14)
- B3: eager vs merged stages → author: stages 3–7 eager, only render coalesced
- B4: `apply_spec` payload and validation → junior default (X14)
- B5: does `setData` update the stored spec → junior default (X14)
- B6: `update` with a type change → author: the partial is the whole new spec
- B7: `update`/`setData` before wasm is ready → junior default (X14)
- B8: `setData` validation and failure → junior default (X14)
- B9: chart type, sizes, fixtures → X11, X15, T2 (deps completed)
- C1: identity vs deep comparison → A5
- C2: `tooltip`/`ariaLabel` rows → junior default (X14)
- C3: stage for keys missing from the table → junior default (X14)
- C4: cleanup for later tickets → junior default (X14)
- C5: heap check as a hard gate → junior default (X14)
- C6: changeset → X12
- C7: `DeepPartial` and type changes → junior default (X14)
- C8: hook after destroy → X7

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: type change uses a new canvas, swapped in on success → junior default; `onCanvasReplaced` hooks added (author)
- B2: Rust warnings drained after every re-entry and rebuild → junior default
- C1: `parse` +1 on every non-'none' update → junior default
- C2: 0×0 / no handle → store spec only; rebuilt handle gets `set_size` → junior default
- C3: shared slot in `setData` → named series only, new slot → junior default
- C4: render failure in the frame → `console.error`, `whenRendered` resolves → junior default
- WART-41 round 2 B1: `onSpecDomChange` hooks now run after every successful update, not only `'none'` rows (author override)
- Assumptions made explicit: narrow spec types can't change type; full rollback on failure; disposers reverse order and error-tolerant; hook symbols non-enumerable

### Round 3
Verdict: NOT READY (no blocking questions). All answers folded into the body and Decisions:
- C1: histogram allowed in browser specs for type-change tests → author override (the ACs win)
- C2: unknown `setData` id thrown synchronously in TS in every state; column errors deferred → junior default
- C3: type-change handle uses creation-time size/DPR; no WART-37 dependency; Notes line added to WART-37 → author override
- C4: type change before ready / at 0×0 replaces the pending spec → junior default
- C5: destroyed guard on `update`, `setData`, `replaceSpec`; later tickets guard their own → junior default
- Assumptions made explicit (Notes): no deep clone of data; same-type partial is a merge; microtask resolve; WART-28's registry refs

### Round 4
Verdict: NOT READY (no blocking questions). Folded:
- C1: fixture page exposes `memory` from its single `init` on `window` → author
- C2: leak cycle = 2-series 640×400 line, `whenRendered`, `destroy` → junior default
- C3: no hooks for `setData` before the first build → junior default
- C4: re-entrant hooks not supported, not tested → author
- C5: `'none'` never masks a stage → junior default
- Assumptions made explicit in Notes

### Round 5
Verdict: NOT READY (one clarifying question). Folded:
- C1: rebuild schedules one coalesced rAF render for the new handle; old handle's pending frame cancelled or retargeted before it is freed; pending `whenRendered()` resolves after the new handle's first paint; `render` +1 exactly → junior default
- Assumptions made explicit in Notes; Notes line added that WART-37 moves frame scheduling into `frame.ts`

### Round 6
Verdict: NOT READY. Folded:
- C1: `setData` calls `apply_spec(slotted, 3)` uncounted; only create/`update`/rebuild count `parse` (flag or counted wrapper) → junior default
- C2: test hook defined in every build; `counters()` throws without `fixture_debug_counters`; `svg()`/`whenRendered()` work everywhere; not in `.d.ts` (X7) → junior default
- Assumptions made explicit in Notes

### Round 7: READY
