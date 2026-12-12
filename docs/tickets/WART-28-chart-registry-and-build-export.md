---
id: WART-28
title: Add chart registry, register() and the per-chart wasm export pattern
status: ready
groomed: 2026-12-11, 4 rounds
tracker: https://linear.app/theboiler/issue/WART-28
depends-on: [WART-4, WART-5, WART-6, WART-8, WART-9, WART-10, WART-11, WART-12, WART-13, WART-14, WART-16, WART-17, WART-18, WART-19, WART-20, WART-21, WART-22, WART-24, WART-27, WART-56]
---

## Why
Apps must ship only the charts they import (plan: "Chart trimming", "Extension point"). That only works if nothing in the wasm file refers to a chart's code except that chart's own export, and if the JS side only reaches an export through a chart object the app imported and registered. This ticket builds that contract once: the `ChartKind` trait, the generic pipeline `build::<K>()`, `Handle::build::<K>()`, the JS `defineChart`/`register` registry, the `createChart` build sequence (X3), and the shared warning sink (X1). After it, the line chart (WART-30) and histogram (WART-34) are each one trait impl, one export and one JS object. Solved when a test chart builds and draws end to end through the pattern, and an unregistered chart type fails with the plan's error.

## Scope
**In scope**
- `crates/wasmchart-core/src/charts/mod.rs`: `ChartKind`, `Transformed`, `Domains`, `AxisOptions`, `AxesOptions`, `MarkCtx`, `Legend`, `LegendItem` (fields filled by WART-31), `ChartError`, `ChartWarning`, the generic `build::<K>()`, `Built<K>` and the object-safe `BuiltChart` trait.
- `crates/wasmchart-core/src/charts/dummy.rs`: the test chart `Dummy`, its spec `DummySpec` and `pub const W000: &str = "W000"`, all behind `#[cfg(any(test, feature = "fixtures"))]`.
- `crates/wasmchart-core/src/warnings.rs`: created empty (no codes) if it does not exist; later tickets add their constants (X1).
- `crates/wasmchart-wasm/src/handle.rs`: extend WART-8's canvas `Handle` and WART-9's gpu `Handle` with `set_size`, `set_datasets`, `warnings`, the generic `build::<K>()`, and `scene_json()` behind `fixtures`; `render()` now draws the built scene through WART-22's `Renderer` trait (X18).
- `crates/wasmchart-wasm/src/charts.rs`: the per-chart export file; `dummy_build` behind feature `fixtures`.
- Cargo features: add `fixtures` to `wasmchart-core` and forward it from WART-56's `wasmchart-wasm/fixtures` (`"wasmchart-core/fixtures"`). `fixtures` is the only test feature (X15); the test wasm itself (`pnpm build:wasm:test`, `packages/conformance/wasm/<pkg>.test.{js,wasm}`) is WART-56's.
- `packages/api/src/registry.ts` (`register`, internal `getChart`), `define-chart.ts` (`defineChart`), `warn.ts` (`warn`, `setWarningsEnabled`), `create-chart.ts` (the X3 sequence; changes WART-8's `createChartFactory` config).
- `packages/canvas/src/index.ts`, `packages/gpu/src/index.ts`: re-export `register` and `defineChart`; pass the new `makeHandle` hook.
- WART-8's artifacts that no longer work with an untyped `{}` spec: `examples/playground/src/main.ts` (and WART-9's spec textarea default), `tests/browser/canvas-clear.spec.ts`, and WART-8's Vitest tests (details in Behaviour).
- `test-chart.html` + `test-chart.ts` in WART-56's fixture page `packages/conformance/page/` (X15, X7), drawing the `dummy` chart with the test wasm through the public API.
- `docs/warnings.md`: create it if absent with X1's table, and add the permanent row for `W000`.
- `scripts/check-chart-exports.mjs` (root script `check:exports`), run in WART-10's `build` job after `pnpm build`.

**Out of scope**
- Line and histogram charts: WART-30, WART-34. A native `build_any(&ChartSpec)` dispatcher is not added; native tests call `build::<K>()` directly.
- `ChartSpec` and every user-facing spec type: WART-12 owns them (X2). `DummySpec` is test-only and not part of the generated TS types.
- `update`, `setData`, `destroy`, stage re-entry: WART-36. Hover/click: WART-38. Public `toSVG`: WART-39.
- `init({ warnings: false })`: WART-39 adds the option and calls `setWarningsEnabled(false)`. WART-39 also adds `warnPage` to `warn.ts` (X1).
- Using `a11yName` for `aria-label`: WART-41. The auto entry and `<wasm-chart>`: WART-42.
- Binaryen trimming and plugins: WART-43–46 (they read the `marker`, X4).
- The test wasm build, the fixture page server and the `check-no-fixtures` script: WART-56 (X15).
- Legend drawing and the `LegendItem` fields: WART-31.
- Per-chart `tick_suffix` for axes: added to `AxisOptions` by WART-34.

## Behaviour
### JS: `createChart(el, spec)` sequence (X3)
1. If `el` is not an `HTMLElement`: throw WART-8's `TypeError('wasmchart: createChart expects an HTMLElement')`.
2. Registry check, synchronous, before any canvas is created:
   - `spec.type` missing or not a string → throw `new ChartSpecError('type', 'missing chart type')`.
   - No chart registered under `spec.type` → throw `new ChartSpecError('type', 'chart "<type>" is not registered; import { <type> } and pass it to register()')`.
   - The lookup happens only here; a `register` call after `createChart` returned does not affect that chart.
3. WART-8 steps 1–2: create the canvas, return the `Chart` object.
4. After `loader.load()` resolves (WART-5):
   1. `const h = await makeHandle(wasm, canvas)` (package hook, below).
   2. `h.set_size(cssW, cssH, dpr)` with WART-8's values read at creation (`el.clientWidth`, `el.clientHeight`, `devicePixelRatio`). A 0×0 element: stop here, no build, no render (WART-8 step 4).
   3. `const { spec: s, data, paths } = extractData(spec)` (WART-56); `const sets = data.map((cols, i) => ingest(wasm, cols, paths[i]))`; `h.set_datasets(sets)`. The Handle keeps the DataSets for later re-entry (WART-36).
   4. `chartDef.getBuild(wasm)(h, s)`.
   5. For each entry of `h.warnings()`: `warn(chart, entry)`.
   6. `h.render()`.
5. Any error after the synchronous return (load, handle creation, ingest, build, render) → `console.error('wasmchart:', err)`; nothing is thrown or rejected. A build error crosses from Rust as a JS object `{ path, message }`; `create-chart.ts` converts it inline to `new ChartSpecError(path, message)` before logging (WART-12's `parseSpecOrThrow` is not used). Any other thrown value (e.g. the `JsError` from `render()` or a `RenderError` from `gpu_handle_new`) is logged as is; its message text is not tested. `warn(chart, entry)` is keyed by the exact `Chart` object `createChart` returned, so dedup survives rebuilds (WART-36).

**Package hook.** WART-8's `makeRenderer: (wasm, canvas) => void | Promise<void>` becomes `makeHandle: (wasm, canvas) => WasmHandle | Promise<WasmHandle>`. Canvas package: `(wasm, canvas) => new wasm.Handle(canvas)` (WART-8's `new_canvas2d` constructor). Gpu package: `(wasm, canvas) => wasm.gpu_handle_new(canvas)`, awaited (WART-9's async constructor, which reads the backend preference from `set_gpu_backend_pref`; its signature is unchanged). Both constructors stay as WART-8 and WART-9 define them.
```ts
interface WasmHandle {
  set_size(cssW: number, cssH: number, dpr: number): void;
  set_datasets(sets: DataSetHandle[]): void;    // DataSetHandle from WART-56
  warnings(): { code: string; path: string; message: string }[];
  render(): void;   // throws on failure (Rust returns Result<(), JsError>)
  free(): void;
}
```

### JS: registry, `defineChart`, warnings
- `defineChart(type, getBuild, { a11yName })` returns `Object.freeze({ type, getBuild, a11yName, marker: 'wasmchart:chart:' + type })` (X4). `marker` must be written as the template so the literal `wasmchart:chart:<type>` appears in the chart module after minification: chart modules call it as `/*#__PURE__*/ defineChart('line', …)`, and `type` equals the `<type>_build` export prefix. Only `a11yName` is validated: missing, empty or whitespace-only → `TypeError('wasmchart: defineChart requires a11yName')`.
- `register(...charts)`: adds each to a module-level `Map<string, ChartDef>`. No argument validation. Same object twice is a no-op; a different object with the same `type` replaces the earlier one.
- `getChart(type): ChartDef | undefined`: internal (exported from `packages/api` for WART-41, not from the two packages' entry points).
- `warn.ts` (X1): `warn(chart: object, { code, path, message })` prints `console.warn('[wasmchart ' + code + '] ' + path + ': ' + message)`, or `'[wasmchart ' + code + '] ' + message` when `path` is empty, in all builds. Dedup is per chart through a module `WeakMap<object, Set<string>>` keyed by the printed line. `setWarningsEnabled(on)` (default on) turns all printing off. No warning event API (D22).
- `ChartSpecError` is WART-56's class: `.path`, `.detail`, `.message === path + ': ' + detail`.

### Rust: `ChartKind` and `build::<K>()`
```rust
pub trait ChartKind {
    type Spec: DeserializeOwned + Validate;          // Validate from WART-12
    type Derived;
    fn common(spec: &Self::Spec) -> &CommonSpec;     // WART-12
    fn axes(spec: &Self::Spec, d: &Self::Derived) -> AxesOptions;
    fn transform(spec: &Self::Spec, data: &[DataSet]) -> Result<Transformed<Self::Derived>, ChartError>;
    fn domains(spec: &Self::Spec, d: &Self::Derived) -> Domains;
    fn marks(spec: &Self::Spec, d: &Self::Derived, cx: &MarkCtx) -> Vec<Mark>;
    fn legend(_: &Self::Spec, _: &Self::Derived, _: &Theme) -> Option<Legend> { None }
}
pub struct Transformed<D> { pub derived: D, pub warnings: Vec<ChartWarning> }
pub struct Domains { pub x: Option<(f64, f64)>, pub y: Option<(f64, f64)>, pub nice_x: bool, pub nice_y: bool }
impl Domains { pub fn new(x: Option<(f64, f64)>, y: Option<(f64, f64)>) -> Self /* nice_x = nice_y = true */; }
pub struct AxisOptions { pub scale: ScaleKind, pub utc: bool, pub title: Option<String>, pub grid: Option<bool> }
pub struct AxesOptions { pub x: AxisOptions, pub y: AxisOptions }
pub struct MarkCtx<'a> { pub plot: Rect, pub x: &'a dyn ContinuousScale, pub y: &'a dyn ContinuousScale, pub theme: &'a Theme }
pub struct ChartWarning { pub code: &'static str, pub path: String, pub message: String }
pub enum ChartError { Spec(SpecError), Internal(String) }   // SpecError from WART-11
pub struct Legend { pub items: Vec<LegendItem> }
pub struct LegendItem { /* fields added by WART-31 */ }
```
`build::<K>(spec: serde_json::Value, data: Vec<DataSet>, size: Size, measure: &dyn TextMeasure) -> Result<Built<K>, ChartError>` runs, in order:
1. Parse `K::Spec` from the `serde_json::Value` with WART-12's path-aware parser (`serde_path_to_error` over `serde_json`). If WART-12 only has `parse_spec_line`/`parse_spec_histogram`, factor out a generic `parse_spec::<T>()` they both call. Then `spec.validate(&data)`. Failures → `ChartError::Spec`. Native tests pass `serde_json::from_str(...)`; the browser path converts first (see `Handle::build`), so the error text comes from the same `serde_json` deserialise path everywhere.
2. `theme = match K::common(&spec).theme() { Light => Theme::light(), Dark => Theme::dark() }` (WART-12 accessor, WART-20 presets).
3. `K::transform(&spec, &data)`, `K::domains`, `K::axes`.
4. Domain fallbacks: `None` → `[0, 1]` for linear and time axes, `[1, 10]` for log. Charts never return non-finite or reversed domains (`debug_assert!`).
5. Scales: `ScaleKind::Linear` → `LinearScale` (WART-13), `Log` → `LogScale`, `Time` → `TimeScale` (WART-14, UTC zone if `utc`, else local, D6). Range x = `[plot.x, plot.x + plot.w]`, y = `[plot.y + plot.h, plot.y]`. When `nice_x`/`nice_y` is true the scale is `nice`d with the axis tick count (`tick_count`, WART-19); when false the domain is used exactly.
6. Layout: `compute_layout` (WART-18) with `title` from `CommonSpec`, axis titles from `AxisOptions.title`, `legend` labels from `K::legend` (if `Some`), style from the theme, and a `tick_labels` callback that builds the scale for the given axis length and returns its tick labels.
7. Guides (WART-19): grid (from `AxisOptions.grid` with `GridOptions::default()` fallback), then `K::marks(&spec, &derived, &cx)`, then axes, then title, in WART-19's order. `Scene { size, background: theme.background, marks }`.

`Built<K> { spec, derived, data: Vec<DataSet>, theme, x: Box<dyn ContinuousScale>, y: Box<dyn ContinuousScale>, layout: Layout, scene: Scene, warnings: Vec<ChartWarning> }` implements `BuiltChart { fn scene(&self) -> &Scene; fn warnings(&self) -> &[ChartWarning]; fn relayout(&mut self, size: Size, measure: &dyn TextMeasure); }`. `relayout` re-runs steps 5–7 with the stored derived data (used by WART-37). WART-36 adds its re-entry methods here; no new per-chart exports ever.

### Rust: `Handle`
The canvas and gpu builds are mutually exclusive features, each with its own `Handle` struct and renderer field (canvas: WART-22's Canvas2D renderer; gpu: WART-24's). The methods below live in one shared `#[wasm_bindgen] impl Handle` block in `handle.rs` behind `#[cfg(any(feature = "canvas", feature = "gpu"))]`; they reach the renderer only through the `Renderer` trait (X18). Per-chart exports (`dummy_build`, later `<type>_build`) take `&mut Handle` and therefore work in both builds; `Handle::build::<K>` itself is a plain Rust generic, not an export.
- `set_size(css_w: f32, css_h: f32, dpr: f32)`: no validation (JS passes `clientWidth`, `clientHeight`, `devicePixelRatio`, always finite and non-negative). `set_datasets(sets: Vec<DataSetHandle>)`: takes ownership and replaces any previously stored sets. `build` clones the stored sets into `Built` (`DataSet: Clone`; if `DataSet` isn't `Clone`, store them as `Rc<DataSet>` and note it in the PR), so the Handle keeps its copy for WART-36.
- `build::<K>(&mut self, spec: JsValue) -> Result<(), JsValue>`: converts the spec with `serde_wasm_bindgen::from_value::<serde_json::Value>(spec)` (a conversion failure → `{ path: '', message }`), then calls `build::<K>` with the stored DataSets (an empty Vec if none were set), the stored size and WART-17's browser `TextMeasure`. On success it replaces the stored `Box<dyn BuiltChart>` and its warnings. On failure the previous chart (if any) stays and `Err` holds a plain object `{ path, message }` (`ChartError::Internal(m)` → `{ path: '', message: m }`).
- `warnings() -> JsValue`: array of `{ code, path, message }`; empty before any build.
- `render(&mut self) -> Result<(), JsError>` (signature kept from WART-8/9): with a built chart, calls `Renderer::render(scene, size, dpr)` (X18) on the package renderer (Canvas2D WART-22; GPU WART-24, created through its async fallible constructor when the handle is made, with the backend preference from WART-9's `set_gpu_backend_pref`); without one, keeps WART-8's clear to the light background. This replaces WART-8's `canvas2d::clear` path for built charts (X18). Errors (e.g. no context) return `Err`, which JS throws and step 5 logs.
- `#[cfg(feature = "fixtures")] scene_json(&self) -> String`: `Scene::to_json()` of the built scene (WART-16), `"null"` before a build.

### Dummy chart (test only)
`DummySpec { type: String /* "dummy" */, value: f64, warn: Option<bool>, #[serde(flatten)] common: CommonSpec }`; no unknown-key check; `Validate for DummySpec` is a no-op `Ok(())`. `transform` returns `value` plus, when `warn` is true, one warning `{ code: W000, path: "warn", message: "test warning" }`. `axes`: both linear, no titles, default grid. `domains`: `Domains::new(Some((0, value)), Some((0, value)))`. `marks`: one `Mark::Rect { rect: cx.plot, fill: Fill { color: theme.palette[0] }, hit: None }`. JS def (test code only): `defineChart('dummy', (w) => w.dummy_build, { a11yName: 'Dummy chart' })`.

### WART-8 artifacts
- Playground `main.ts` (and WART-9's spec textarea, if merged): the default spec `{}` now throws. Wrap `createChart` in `try/catch` and show the `ChartSpecError` message in place of the chart. WART-30 replaces the default with a line spec.
- `tests/browser/canvas-clear.spec.ts`: open `test-chart.html` on WART-56's fixture page server (port 4174, X15) instead of the playground. Per X7 the page imports `@wasmchart/canvas` from source (WART-56's alias maps its glue to `packages/conformance/wasm/canvas.test.js`), calls `init({ wasm: <canvas.test.wasm url> })`, defines and registers `defineChart('dummy', (w) => w.dummy_build, …)`, and draws `{ type: 'dummy', value: 1 }` in a 600×300 div. Assertions: the pixel at (1,1) is the background `rgba(255,255,255,255)`, the centre pixel is `palette[0]` `#0072B2`, and WART-8's backing-size checks at DPR 1 and 2 are unchanged.
- WART-8's Vitest tests register a fake chart def before calling `createChart`; the 0×0 test asserts no `build` and no `render` call.

**Stated assumptions.**
- WART-8's `createChartFactory` is changed in place to take `makeHandle`; the name `makeRenderer` is removed everywhere, docs included.
- All `depends-on` tickets are merged before work starts (C9); otherwise follow "If something unforeseen comes up".
- WART-22's `Renderer::render(scene, size, dpr)` and WART-9/24's GPU constructor are as those tickets define them.
- `fixtures` is off in every release build, so `dummy_build` never reaches `canvas.wasm` or `gpu.wasm`.
- The firefox and webkit Playwright projects may fail without blocking the PR until WART-51 (X13).
- The changeset is a one-line summary of the registry and the `makeHandle` hook.

## API
```ts
export interface ChartDef<T extends string = string> {
  readonly type: T; readonly getBuild: (wasm: WasmExports) => BuildFn;
  readonly a11yName: string; readonly marker: `wasmchart:chart:${T}`;
}
export type BuildFn = (handle: WasmHandle, spec: unknown) => void;
export function defineChart<T extends string>(type: T, getBuild: (wasm: WasmExports) => BuildFn, options: { a11yName: string }): ChartDef<T>;
export function register(...charts: ChartDef[]): void;
export function createChart(el: HTMLElement, spec: ChartSpec): Chart;   // ChartSpec = WART-12's generated union
```
`WasmExports` is the glue module namespace type the WART-5 loader resolves to (`E`). `createChart` is typed with the full generated `ChartSpec` union regardless of registration; the registration check is runtime only. Tests that pass a `dummy` spec cast it (`as unknown as ChartSpec`). `pnpm gen:types` never enables `fixtures`.
```rust
#[cfg(feature = "fixtures")] #[wasm_bindgen]
pub fn dummy_build(h: &mut Handle, spec: JsValue) -> Result<(), JsValue> { h.build::<Dummy>(spec) }
```
Not breaking (nothing published). Bundle impact: registry, `defineChart` and warn sink, under 1 KB of JS; no chart code.

## Acceptance criteria
- [ ] Native (`cargo test -p wasmchart-render --features testing`, WART-21's harness, X16): `build::<Dummy>` at 640×400 with `FixedMetrics` produces insta SVG snapshot `dummy` with axes, gridlines and one rect; a unit test asserts that rect equals `built.layout.plot`.
- [ ] Native, in `charts/mod.rs` unit tests with private `#[cfg(test)]` `ChartKind` impls, asserting on `built.x.domain()` / `built.y.domain()` (WART-13's scale domain accessor): `domains` returning `None` on both axes builds linear scales over `[0, 1]`; a log axis gets `[1, 10]`; `nice_x: false` keeps the domain exactly (`[0.3, 7.1]` stays `[0.3, 7.1]`).
- [ ] Native: `relayout` from 640×400 to 320×200 moves the dummy rect to the new `layout.plot`.
- [ ] Native: a failing build (`value: "x"`) returns `ChartError::Spec` with path `value`.
- [ ] Vitest (`packages/api/tests/registry.test.ts`): unregistered type throws `ChartSpecError` with `.path === 'type'` and `.detail === 'chart "histogram" is not registered; import { histogram } and pass it to register()'` and appends no canvas; no `type` → `.detail === 'missing chart type'`; non-element → `TypeError` (checked before the type); registering twice is a no-op; the registered def's `getBuild` is called with the wasm namespace (fake loader and fake handle); the call order on the fake handle is `set_size`, `set_datasets`, build, `warnings`, `render`.
- [ ] Vitest: a fake build that throws `{ path: 'x.scale', message: 'bad' }` leads to one `console.error` with `'wasmchart:'` and a `ChartSpecError` whose `.path === 'x.scale'`; `createChart` itself does not throw.
- [ ] Vitest (`define-chart.test.ts`): `defineChart('dummy', fn, { a11yName: 'Dummy chart' })` is frozen, `.a11yName === 'Dummy chart'`, `.marker === 'wasmchart:chart:dummy'`; missing, empty or `'  '` a11yName throws the `TypeError`; `getChart('dummy')` returns it after `register`.
- [ ] Vitest (`warn.test.ts`): the same chart and line twice → one `console.warn` with text `[wasmchart W000] warn: test warning`; two charts → one each; empty path → `[wasmchart W000] test warning`; `setWarningsEnabled(false)` → none.
- [ ] Browser (`tests/browser/canvas-clear.spec.ts`, all T1 projects; firefox/webkit non-gating per X13): the dummy chart draws as described above.
- [ ] wasm-bindgen-test (`crates/wasmchart-wasm/tests/build.rs`, `--features canvas,fixtures`, headless Chrome): `dummy_build` succeeds; `scene_json()` has exactly one `rect` mark with positive width and height inside the scene size; with `warn: true` `warnings()` is one `W000` entry; an invalid spec (`value: "x"`) yields `Err` equal to `{ path: 'value', message }` where `message` equals the message the native test gets from `build::<Dummy>(serde_json::from_str(r#"{"type":"dummy","value":"x"}"#))`, and the previous scene is kept.
- [ ] `pnpm check:exports` (`scripts/check-chart-exports.mjs`) passes in CI and fails closed: any thrown error or missing file exits non-zero. It (1) scans `crates/wasmchart-wasm/src/**/*.rs`, ignoring any line whose trimmed text starts with `//` (including `///` and `//!`; block comments and string literals are not special-cased, so avoid the word there), and fails on any whole-word `ChartSpec` (`ChartSpecError` does not match); (2) compiles the release `packages/canvas/wasm/canvas.wasm` and `packages/gpu/wasm/gpu.wasm` with `new WebAssembly.Module(bytes)` and fails if `WebAssembly.Module.exports(m)` contains `dummy_build`; (3) exits non-zero if either file is missing.
- [ ] `docs/warnings.md` has X1's table with the row `| W000 | test warning | Dummy chart with warn: true (tests only) | WART-28 |`.

## Testing
- Native: `crates/wasmchart-core/src/charts/` unit tests; snapshot and layout tests in `crates/wasmchart-render/tests/dummy.rs` (feature `testing`, WART-21 harness, snapshots at `tests/snapshots/dummy.snap.svg`, X16; X11 defaults: 640×400, light theme, `FixedMetrics`, `TZ=UTC`).
- Wasm: `wasm-bindgen-test` in headless Chrome (WART-10 lane).
- TS: Vitest in `packages/api/tests/` (X12).
- Browser: root Playwright config (T1).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Doc comment on `ChartKind` lists the plan's five-step "Recipe for each new chart" verbatim, plus one sentence: "Register the chart with `register()`; `defineChart` takes `{ a11yName }` and adds the trimming marker automatically."
- [ ] One changeset for `@wasmchart/canvas` and `@wasmchart/gpu`, bump `minor` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`), titled per C2, squash-merged once all required checks are green (D16, C1, C2)

## Decisions
- Q: `DummySpec` fields and checks? → A: `type: String`, no unknown-key check, `Validate` is `Ok(())` (junior default)
- Q: Which lines does `check:exports` skip? → A: Trimmed lines starting with `//` (incl. `///`, `//!`); block comments and strings not handled (junior default)
- Q: Does `set_size` validate input? → A: No (junior default)
- Q: `set_datasets` twice, and DataSet ownership in `build`? → A: Replaces; `build` clones (or `Rc` if not `Clone`) (junior default)
- Q: Language and packaging? → A: Rust to wasm, two npm packages with one API; no public Rust API (repo: docs/decisions.md D1, D2)
- Q: Low-level `renderToCanvas`/`computeScene` API? → A: No (repo: docs/decisions.md D13)
- Q: How do data and errors cross into `build`, and where do async errors go? → A: `createChart` checks the element, then the registry (sync, no canvas); after load: `extractData` → `ingest` per data object → `set_datasets` → `getBuild(wasm)(handle, spec)`; Rust errors cross as `{ path, message }` and become `ChartSpecError(path, detail)`; async errors go to `console.error('wasmchart:', err)`; the Handle keeps its DataSets (repo: docs/decisions.md X3)
- Q: Does `ChartKind::legend` get the theme? → A: Yes, `&Theme` (repo: docs/decisions.md X3)
- Q: Warning output, dedup, format and table? → A: `warn.ts` owned here; `console.warn` in all builds, dedup per chart via `WeakMap<object, Set<string>>` keyed by the printed line; `[wasmchart Wnnn] path: message`; `docs/warnings.md` table `| Code | Message | When | Added by |`; `init({ warnings: false })` silences (repo: docs/decisions.md D22, X1)
- Q: Where is W000 defined, and is its doc row permanent? → A: `pub const W000` in `dummy.rs` under `fixtures`; `warnings.rs` stays code-free here; the row is permanent (repo: docs/decisions.md X1)
- Q: What does `defineChart` return for trimming? → A: A frozen object with `marker: 'wasmchart:chart:<type>'`; chart modules side-effect free with `/*#__PURE__*/` (repo: docs/decisions.md X4)
- Q: Where does a chart's generated accessible name come from? → A: Required `a11yName` in `defineChart`'s options; WART-41 reads it via `getChart` (author)
- Q: Which error property do tests check? → A: `.path` and `.detail` (WART-56's class) (author)
- Q: What happens to WART-8's playground and tests? → A: Tests move to a registered test chart drawn with the test wasm; the playground shows the error text until WART-30 (author)
- Q: Which test feature, test wasm and fixture page? → A: Only `fixtures`; the test wasm and `packages/conformance/page/` are WART-56's (repo: docs/decisions.md X15)
- Q: Where do snapshots live and which feature runs them? → A: `tests/snapshots/<name>.snap.svg` via WART-21's harness under `--features testing`, tests in `crates/wasmchart-render/tests/` (repo: docs/decisions.md X16)
- Q: What type does generic `build` take, and where do parse errors come from? → A: `serde_json::Value`; the browser converts with `serde_wasm_bindgen::from_value::<serde_json::Value>`; native tests use `serde_json::from_str`; one `serde_json` error path everywhere (coordinator override)
- Q: How are the `Domains` fallback and nice opt-out tested? → A: Private `#[cfg(test)]` `ChartKind` impls in `charts/mod.rs` unit tests, asserting on the scale domain accessor (junior default)
- Q: How does the gpu package make its handle, and how is `Handle` code shared? → A: `makeHandle = (wasm, canvas) => wasm.gpu_handle_new(canvas)`, awaited; shared methods in one `impl` behind `any(canvas, gpu)`; each build keeps its own renderer field (coordinator override)
- Q: `render()` failure? → A: Keeps `Result<(), JsError>`; TS `render(): void` throws; logged per X3 (coordinator override)
- Q: `parseSpecOrThrow` or inline conversion? → A: Inline in `create-chart.ts`; WART-12 drops `parseSpecOrThrow` (coordinator override)
- Q: How do browser tests reach the dummy chart? → A: Fixture page imports packages from source with the test-glue alias and `init({ wasm })` (repo: docs/decisions.md X7)
- Q: GPU behavioural test here? → A: None; gpu code must compile and pass `check:exports` (junior default)
- Q: `Dummy` with `value <= 0`? → A: Not hardened; tests use positive `value` (junior default)
- Q: `warn` key? → A: The exact returned `Chart` object (junior default)
- Q: How does `render()` draw? → A: WART-22's `Renderer` trait; GPU constructor async and fallible; backend preference via `set_gpu_backend_pref` (repo: docs/decisions.md X18)
- Q: How does a generic `build` read title, axis options and theme? → A: `ChartKind::common` and `ChartKind::axes`; `Built` stores scales, DataSets, theme and layout (author)
- Q: How do tests inspect the Scene from wasm? → A: `Handle::scene_json()` behind `fixtures` (author)
- Q: How are the dispatch and export checks done? → A: One script, `scripts/check-chart-exports.mjs`, using `WebAssembly.Module.exports` (author)
- Q: Can a chart opt out of `nice`? → A: `Domains.nice_x`/`nice_y` (default true); added for the histogram's x axis (author, for WART-34)
- Q: Domain with no finite data? → A: `[0, 1]` (linear, time), `[1, 10]` (log) (author; WART-13 defines none)
- Q: Zero-width domain? → A: WART-13's `nice` rule (repo: docs/tickets/WART-13-linear-log-scales.md)
- Q: Is `build_any(&ChartSpec)` needed? → A: No; native tests call `build::<K>()` directly, and `ChartSpec` stays WART-12's (repo: docs/decisions.md X2; author)
- Q: How is `createChart`'s spec typed? → A: Full generated `ChartSpec` union; runtime registration check only (author)
- Q: Register a different object under an existing type? → A: Replaces it, no error (author)
- Q: Is `size` CSS or device px, and where does it come from? → A: CSS px via `set_size(cssW, cssH, dpr)` with WART-8's creation-time values (junior default)
- Q: Handle state before and after builds? → A: `warnings()` empty before any build; a failed build keeps the previous chart; a successful rebuild replaces warnings; the JS dedup set lives as long as the chart (junior default)
- Q: Does `relayout` get a test? → A: Yes, one native test (junior default)
- Q: Which `defineChart`/`register` inputs are validated? → A: Only `a11yName`; `getChart` is internal; the dummy def lives in test code (junior default)
- Q: How is the test feature wired? → A: `wasmchart-wasm/fixtures` forwards `wasmchart-core/fixtures`; never enabled by `gen:types`; tests cast the dummy spec (repo: docs/decisions.md X15; junior default)
- Q: Recipe doc comment? → A: The plan's five steps verbatim plus a sentence on `register` and `a11yName` (junior default)
- Q: Dependencies? → A: Every ticket whose deliverable is used is in `depends-on` (repo: docs/decisions.md T2)
- Q: Changeset? → A: One changeset for both packages, `minor` (repo: docs/decisions.md X12)
- Q: Browser test projects? → A: The four T1 projects; firefox/webkit non-gating until WART-51 (repo: docs/decisions.md T1, X13)
- Q: How are PRs merged? → A: PR from the Linear branch, squash-merge on green (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Plan: "Extension point" (ChartKind, per-chart exports), "Chart trimming" (why no central match), "Developer API" (error text).
- WART-6 spike notes (`docs/spikes/trimming.md`) on glue constraints apply to how exports are declared.
- WART-36 adds stage re-entry methods to `BuiltChart`; its hooks also use the `fixtures` feature (X15).

## Grooming log

### Round 1
- B1 data into `build::<K>()` → `set_datasets` on the Handle before `getBuild(wasm)(h, s)`, X3 sequence (repo: docs/decisions.md X3; coordinator override)
- B2 path-bearing errors across the boundary → `JsValue { path, message }`; async errors via `console.error` with `ChartSpecError` (repo: docs/decisions.md X3; coordinator override)
- B3 unregistered-type message → fixed strings; tests assert `.path`/`.detail` (coordinator override)
- B4 when the registry check runs → synchronously in `createChart`, before the canvas (repo: docs/decisions.md X3; coordinator override)
- B5 existing WART-8 artifacts → playground and canvas-clear test moved to a registered test chart (coordinator override)
- B6 inputs for generic build → `common()`, `axes()` on `ChartKind`; `Built` stores scales, datasets, theme (coordinator override)
- B7 scene inspection → `scene_json()` behind `fixtures` (repo: docs/decisions.md X15; coordinator override)
- B8 missing dependencies → full list per T2 (repo: docs/decisions.md T2)
- B9 export check → one script, `pnpm check:exports`, does both checks (coordinator override)
- C1 W000 location → `dummy.rs` under `fixtures`; doc row permanent (repo: docs/decisions.md X1; coordinator override)
- C2 `Domains` fallbacks → `[0, 1]`, `[1, 10]` on log; nice flags (junior default)
- C3 Handle lifecycle → empty warnings before build; a failed build keeps the previous chart (junior default)
- C4 `relayout` → native unit test (junior default)
- C5 warn dedup store → module-level `WeakMap<object, Set<string>>` (repo: docs/decisions.md X1)
- C6 registry validation → only `a11yName` validated; `register()` with no args is a no-op (junior default)
- C7 TS `ChartSpec` and dummy → tests cast the spec (junior default)
- C8 `build_any` → dropped; generic `build::<K>()` only (junior default)
- C9 changesets → one changeset, `minor` (repo: docs/decisions.md X12)
- C10 docs recipe → doc comment lists the plan's steps (junior default)
- `defineChart` returns `marker` (repo: docs/decisions.md X4; coordinator override); `legend` gets `&Theme` (coordinator override)

### Round 2
- B1 gpu `makeHandle` and shared `Handle` code → `wasm.gpu_handle_new(canvas)`, awaited; shared `impl` behind `any(canvas, gpu)`; per-build renderer field (coordinator override)
- B2 `render()` failure → `Result<(), JsError>` kept; TS throws; logged per X3 (coordinator override)
- C1 `parseSpecOrThrow` → inline conversion in `create-chart.ts` (coordinator override)
- C2 gpu behavioural test → none; compile + `check:exports` (junior default)
- C3 `Dummy` with `value <= 0` → tests use positive values (junior default)
- C4 `warn` key → the returned `Chart` object (junior default)
- C5 "fails closed" → any thrown error or missing file exits non-zero (junior default)
- Restated X7 → `test-chart.html` uses the public API from source with the test-glue alias (repo: docs/decisions.md X7)

### Round 3
- B1 spec type for generic `build` → `serde_json::Value`; `Handle::build` converts with `serde_wasm_bindgen::from_value`; wasm-bindgen-test expects the native `serde_json` message (coordinator override)
- B2 `Domains` tests → private `#[cfg(test)]` `ChartKind` impls in `charts/mod.rs`, asserting on the scale domain accessor (junior default)
- C1 `DummySpec` → `type: String`, no unknown-key check, no-op `Validate` (junior default)
- C2 comment lines in `check:exports` → trimmed `//` prefix incl. `///`/`//!` (junior default)
- C3 `set_size` validation → none (junior default)
- C4 DataSet ownership → `set_datasets` replaces; `build` clones (or `Rc`) (junior default)
- Assumptions stated in the body (makeHandle rename, merged deps, renderer API, `fixtures` off in release, X13, changeset text) (junior default)

### Round 4: READY
