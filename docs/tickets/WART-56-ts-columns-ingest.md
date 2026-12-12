---
id: WART-56
title: Convert row objects and typed arrays to columns in the TS API
status: ready
groomed: 2026-12-11, 5 rounds
tracker: https://linear.app/theboiler/issue/WART-56
depends-on: [WART-3, WART-4, WART-5, WART-8, WART-10, WART-11]
---

## Why
Users pass chart data as columns (`Float64Array`, `number[]`, `Date[]`, `string[]`) or as arrays of row objects. The TS API must turn all of these into columns, copy each numeric array into wasm memory exactly once, and fail with a `ChartSpecError` that names the exact place when the data is malformed. This is the TS half of ingest; the Rust `DataSet` is WART-11. Solved when any supported input reaches a Rust `DataSet` through the wasm boundary, a `Float64Array` is never copied in JS, and bad data throws `ChartSpecError` with the right path.

## Scope
**In scope**
- `packages/api/src/data/columns.ts`: `toColumns`, `extractData`, types `ColumnInput`, `DataInput`, `NormalizedColumns`.
- `packages/api/src/data/ingest.ts`: `ingest(wasm: GlueExports, cols, path)` that feeds the wasm builder and maps errors; `GlueExports` is the wasm-bindgen glue module namespace (the object WART-5's internal loader holds, or the `<pkg>.test.js` module in tests). `DataSetHandle` gains `len()` (row count, 0 with no columns) and `names()` (`string[]`, insertion order), always compiled in (not `fixture_*`), plus the Rust-only `pub(crate) fn as_dataset(&self) -> &DataSet` that WART-12's fixture exports use.
- `packages/api/src/errors.ts`: `ChartSpecError` (this ticket owns it; WART-12 and later tickets import it).
- The test wasm build (X7): cargo feature `fixtures` on `wasmchart-wasm` (off in published builds) and root script `pnpm build:wasm:test`, which builds `wasmchart-wasm` with `canvas,fixtures` and `gpu,fixtures` through WART-4's pipeline via `buildWasm({ crate: 'wasmchart-wasm', features: ['<pkg>', 'fixtures'], outDir: 'packages/conformance/wasm/<pkg>', outName: '<pkg>.test' })` once per package (separate outDirs, because `buildWasm` recreates its `outDir`; same wasm-opt settings as release), after which a small `scripts/build-wasm-test.mjs` (which is what `pnpm build:wasm:test` runs) flattens them into `packages/conformance/wasm/`, producing `canvas.test.js` + `canvas.test.wasm` and `gpu.test.js` + `gpu.test.wasm` (the folder is git-ignored). `fixtures` is the only test feature (X15); every later `fixture_*` export is `#[cfg(feature = "fixtures")]`.
- **The shared fixture page (X15)**: `packages/conformance/page/` (`index.html`, `main.ts`), Vite on port 4174 with `strictPort` and `server.fs.allow` = repo root, plus its entry in the root `playwright.config.ts` `webServer` array. Specs open it, import `/packages/conformance/wasm/<pkg>.test.js`, call its default init with the `.test.wasm` URL, then call exports on the module; repo files (`tests/fixtures/…`, `tests/snapshots/…`, `packages/api/src/…`) are fetched or imported from the same server. The public `init({ wasm })` is not used for raw exports. For public-API tests (X7), the page's `vite.config.ts` also sets `resolve.alias`, mapping each package's generated glue module (the module `@wasmchart/canvas` / `@wasmchart/gpu` import from their build output) to `packages/conformance/wasm/<pkg>.test.js`, so a spec can import `@wasmchart/canvas` and `@wasmchart/gpu` from source and call `init({ wasm: <url of <pkg>.test.wasm> })` with matching glue. A release glue is never paired with a test wasm.
- **CI (X15)**: the `build` job runs `pnpm build:wasm:test` and uploads artifact `test-wasm` (`packages/conformance/wasm/`); every browser job downloads it.
- **`scripts/check-no-fixtures.mjs`** (X15): uses the npm `wabt` devDependency (pinned exactly) to list the exports of the wasm paths given as CLI arguments, defaulting to `packages/canvas/dist/canvas.wasm` and `packages/gpu/dist/gpu.wasm`, and exits non-zero if any name starts with `fixture_`; fails closed if a file is missing. Run in the `build` job after `pnpm build`. Vacuous until a ticket adds a `fixture_*` export; added anyway.
- `crates/wasmchart-wasm/src/data.rs`: `DataSetBuilder` wasm-bindgen export over WART-11's `DataSet::from_columns`.
- Export `ChartSpecError` from both package entry points (`@wasmchart/canvas`, `@wasmchart/gpu`).

**Out of scope**
- Spec validation and generated spec types (WART-12).
- Attaching data to a chart handle, `createChart` wiring, `setData` fast path (WART-28, WART-36).
- Zero-copy views into wasm memory (plan: only if profiles show the copy matters).
- Typed arrays other than `Float64Array` (e.g. `Float32Array`, `Int32Array`) are treated as `ArrayLike<number>` and converted, not passed through.

## Behaviour
**Types**
```ts
export type ColumnInput =
  | Float64Array
  | ArrayLike<number | null | undefined>
  | ArrayLike<Date | null | undefined>
  | ArrayLike<string | null | undefined>;
export type DataInput = Record<string, ColumnInput> | Record<string, unknown>[];
export type NormalizedColumn =
  | { name: string; kind: 'f64' | 'time'; values: Float64Array }
  | { name: string; kind: 'str'; values: (string | null)[] };
export type NormalizedColumns = NormalizedColumn[]; // order = key order of the input
```

**`toColumns(input: DataInput, path: string): NormalizedColumns`**
- An array input is treated as rows; anything else as a column object.
- `Float64Array` column → `{ kind: 'f64', values: <the same instance> }` (no JS copy).
- Other numeric arrays → `Float64Array.from(...)`, `null`/`undefined` → NaN.
- Column type = type of its first non-null value: `number` → f64; `Date` → time (`getTime()`, invalid Date → NaN); `string` → str. All-null or empty column → f64 filled with NaN.
- A value of another type later in the column → `ChartSpecError` with path `<path>.<name>[<i>]` and detail `expected <number|Date|string>, got <typeof value, or "Date"/"null">`. Booleans, objects, bigint are rejected the same way.
- Rows: column names = union of keys in first-seen order; a missing key in a row is null for that row; a row that is not a plain object → `ChartSpecError` `<path>[<i>]: expected an object`.
- Mismatched column lengths are **not** checked here; the Rust builder reports them (one source of the message).

**`extractData(spec: object): { spec: object; data: NormalizedColumns[]; paths: string[] }`**
- Deep-copies the spec (structured clone of plain objects/arrays; typed arrays are not cloned) and replaces every property named `data` with `{ "$data": <index> }`, collecting `toColumns(value, path)` and the path (`data`, `series[0].data`, …). Array indices use `[i]`, object keys `.key`. The input object is not mutated.

**Wasm boundary (`crates/wasmchart-wasm/src/data.rs`)**
```rust
#[wasm_bindgen] pub struct DataSetBuilder { .. }
#[wasm_bindgen] impl DataSetBuilder {
    #[wasm_bindgen(constructor)] pub fn new(path: String) -> DataSetBuilder;
    pub fn add_f64(&mut self, name: String, values: Box<[f64]>);   // the single copy into wasm memory
    pub fn add_time(&mut self, name: String, values: Box<[f64]>);
    pub fn add_str(&mut self, name: String, values: JsValue) -> Result<(), JsValue>; // (string|null)[]
    pub fn finish(self) -> Result<DataSetHandle, JsValue>; // Err = { path, message } from SpecError
}
```
`DataSetHandle` is an opaque wasm-bindgen struct owning the `DataSet`; WART-28 consumes it. `ingest()` builds one builder per data object and turns an `{ path, message }` error into `ChartSpecError`.

**`ChartSpecError`**
```ts
export class ChartSpecError extends Error {
  readonly name = 'ChartSpecError';
  constructor(readonly path: string, readonly detail: string) { super(`${path}: ${detail}`); }
}
```

- Importing these modules touches no `window`/`document` (D10).
- Sizes: no limit beyond wasm memory. Each `Float64Array` costs one copy (8 bytes × rows) into wasm memory.
- Renderers: not applicable.

**Implementation details (round 1)**
- **Unsupported shapes**: any non-array-like column → `ChartSpecError('<path>.<name>', 'expected an array or typed array')` (this includes `DataView`, `BigInt64Array` and plain objects); a non-array, non-object `data` (null, string, number, function) → `ChartSpecError(path, 'expected an object or an array of objects')`. A typed array passed as the whole `DataInput` takes the same error. Array holes count as `undefined` (null). `extractData` replaces every `data` property at any depth (including user keys like `meta.data`) but does not recurse into the replaced value.
- **Row mode**: rows are converted to columns before type checks, so type errors use `<path>.<name>[<i>]`; a row that is not an object → `<path>[<i>]`. A plain-object row is any non-null object that is not an array or `Date` (`Object.create(null)` passes); only own enumerable string keys count. Nested objects/arrays as values → the type error.
- **Clone**: a hand-written recursive copy of plain objects and arrays; everything else (typed arrays, Dates, primitives, functions) kept by reference; `undefined` values kept.
- **Builder lifecycle**: `add_str` defensively rejects non-string, non-null with `{ path: '<path>.<name>', message: 'expected string or null' }`. `ingest` wraps the builder calls in `try/finally` and frees the builder when anything throws. Only objects with string `path` and `message` become `ChartSpecError`; other errors are rethrown unchanged.
- **Exports**: both package entries export `ChartSpecError`, `type DataInput`, `type ColumnInput` from `@wasmchart/api` (bundled into each, so the classes are separate). The export assertions in `scripts/check-dist.mjs` (WART-5/WART-8 list) are extended in this PR with `ChartSpecError`, `DataInput` and `ColumnInput`.
- **Browser runs**: the spec only loads the test glue and calls `ingest`; no chart and no GPU, so the gpu package passes in every project. No extra limits on the 1M-row test; a WebKit failure is non-gating (X13).
- **Type labels**: `instanceof Date` (a cross-realm Date gets the "expected number, got object" error); labels `number`, `Date`, `string`; "got null" cannot occur for columns.
- **Flow**: WART-28 calls `extractData` before the Rust parse; WART-12's validator sees only `{ "$data": n }`.
- **Changeset**: `.changeset/<any-name>.md` naming `@wasmchart/canvas` and `@wasmchart/gpu` at `minor`.

**Round 2 details**
- **Conformance package**: `packages/conformance/package.json` name `wasmchart-conformance`, private, `scripts.dev = "vite"`. The root `webServer` entry: command `pnpm --filter wasmchart-conformance dev --port 4174 --strictPort`, url `http://localhost:4174`, `reuseExistingServer: !process.env.CI`.
- **WART-11 API**: used as it stands; if it does not fit, the builder in `data.rs` adapts and the PR notes it (D12).
- Row mode on `[]` or `{}` yields `[]`; `ingest` of that gives `len() === 0`, `names()` = `[]`. Float64Array subviews pass through as the same instance; wasm-bindgen copies only the viewed range. The 1M-row test builds its arrays inside the page. `wabt` is pinned exactly (C4).

**Round 3 details**
- WART-4's `buildWasm` is not changed; `features` is an array.
- The smoke spec passes `'#chart canvas'` to WART-8's `readPixel`/`centrePixel`.
- **Glue alias**: the Vite alias matches the resolved absolute path of `packages/<pkg>/wasm/<pkg>.js` and points it at `packages/conformance/wasm/<pkg>.test.js`; the page imports that same relative specifier for the `import.meta.resolve` check. It works on a clean checkout because the target is the conformance output.
- `fixtures = []` in `crates/wasmchart-wasm/Cargo.toml`, not in `default` (WART-4 passes `--no-default-features`).
- `ChartSpecError` messages are `${path}: ${detail}`. The raw-export 1M-row spec asserts the `{ path, message }` object thrown by `finish()`, not a `ChartSpecError`. T1's `packages/*/tests/**/*.spec.ts` glob picks up `page.spec.ts` and `ingest.spec.ts` with no config change.

**Round 4 details**
- `page.spec.ts` holds only the glue-loading, alias and `createChart` smoke checks.
- `DataSetHandle` is defined in `crates/wasmchart-wasm/src/data.rs` by this ticket; `len()` returns `usize` (a JS number) and `names()` `Vec<String>`, wrapping WART-11's `DataSet::len()`/`names()`.
- In `ingest`, a `Float64Array` goes to `add_f64` or `add_time` by its kind (wasm-bindgen's `Box<[f64]>` is the single copy); `str` columns go to `add_str` as `(string|null)[]`. A thrown `{ path, message }` becomes `new ChartSpecError(path, message)`, so `err.message` is `${path}: ${message}`.

## API
`ChartSpecError` becomes a public export of both packages (identical in each, D2). `DataInput`/`ColumnInput` are exported types (used by the generated spec types, WART-12). Not breaking (nothing public yet). The builder adds a little glue to both wasm files; no per-chart trimming impact.

## Acceptance criteria
- [ ] TS unit tests pass for: Float64Array returned as the same instance (`===`); `number[]` with null/undefined → NaN; `Float32Array` converted to Float64Array; `Date[]` → time ms; invalid Date → NaN; string column with null; all-null column → f64 NaN; mixed types → `ChartSpecError` with `path === 'data.t[5]'`; boolean rejected; rows with a missing key; a non-object row; `extractData` on a spec with two series yields paths `['series[0].data', 'series[1].data']`, replaces them with `{ $data: 0 }` / `{ $data: 1 }`, and leaves the input deeply equal to before.
- [ ] Browser spec `packages/api/tests/browser/ingest.spec.ts` (on the X15 fixture page, raw exports from `<pkg>.test.js`): a builder with a 1,000,000-value column `t` and a 999,999-value column `ms` at path `series[1].data` rejects with `{ path: 'series[1].data.ms', message: 'length 999999, expected 1000000' }`.
- [ ] `pnpm build:wasm:test` produces `canvas.test.{js,wasm}` and `gpu.test.{js,wasm}`; the `build` job uploads them as `test-wasm`, and `scripts/check-no-fixtures.mjs` passes on the release `canvas.wasm` and `gpu.wasm` (its failure is shown once in the PR on a scratch `.wat` module exporting `fixture_x`, compiled with wabt and passed as an argument; nothing committed).
- [ ] The X15 fixture page serves on port 4174 through the root `webServer` entry; a smoke spec `packages/conformance/tests/page.spec.ts` loads both test glues on it.
- [ ] Same smoke spec, package `canvas`: imports `@wasmchart/canvas` from source through the alias, calls `init({ wasm: '/packages/conformance/wasm/canvas.test.wasm' })`, then `createChart(document.getElementById('chart'), {})` (WART-8) on the page's `<div id="chart" style="width:600px;height:300px">`; polling with `expect.poll` until the centre pixel is non-transparent, the centre pixel and (1, 1) equal rgba(255,255,255,255) (WART-8's `tests/browser/helpers/pixels.ts`, default DPR). The page also imports the glue through the same alias specifier the packages use, and the spec asserts its resolved URL (`import.meta.resolve` in the page) ends with `/packages/conformance/wasm/canvas.test.js`.
- [ ] In `packages/api/tests/browser/ingest.spec.ts` (next to the 1M-row raw-export test), for package `canvas` and `gpu` (T1 parametrisation): `ingest` (imported from `/packages/api/src/data/ingest.ts` on the X15 page) of row objects and of columns through the test glue returns a handle whose `len()` and `names()` match the input; the mismatched case throws `ChartSpecError` with `message === 'series[1].data.ms: length 99, expected 100'`.
- [ ] `pnpm check:ssr` (WART-8) after `pnpm build`: Node import of both packed packages still succeeds (no `window`/`document` at import).

## Testing
TS unit tests in `packages/api/tests/data/columns.test.ts` (root Vitest, X12). Boundary and browser behaviour: Playwright spec `packages/api/tests/browser/ingest.spec.ts` on the X15 fixture page, run in the four root Playwright projects `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit` (T1, root `playwright.config.ts` from WART-10); `firefox` and `webkit` are non-gating until WART-51 (X13). No wasm-bindgen-test job in M1 (WART-51 adds it).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] TSDoc on `ChartSpecError`, `DataInput`, `ColumnInput`
- [ ] One changeset naming `@wasmchart/canvas` and `@wasmchart/gpu`, bump `minor`, noting the new `ChartSpecError` export (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: How do row objects cross into wasm? → A: Converted to columns in TS; numbers cross as Float64Array with one copy. (repo: docs/architecture-plan.html, "Data boundary")
- Q: How is ingest split? → A: WART-11 Rust half; this ticket the TS half (rows → columns, typed-array pass-through, mismatched-length error with path). (repo: docs/decisions.md A3)
- Q: Same API in both packages? → A: Yes; one TS source in `packages/api`. (repo: docs/decisions.md D2)
- Q: Server-safe import? → A: Yes. (repo: docs/decisions.md D10)
- Q: Which browsers in CI? → A: Playwright Chromium, Firefox and WebKit on every PR. (repo: docs/decisions.md D20)
- Q: Changesets? → A: Yes, one fixed version group. (repo: docs/decisions.md D7)
- Q: Where is the length check done? → A: Only in Rust (WART-11), so the message has one source. (author)
- Q: Column type inference? → A: From the first non-null value. (author)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Where do browser specs live and which projects run them? → A: One root `playwright.config.ts` (WART-10) with exactly four projects; specs under `packages/*/tests/**/*.spec.ts`, `examples/**/tests/**/*.spec.ts` or `tests/browser/**`; no ticket adds projects; specs parametrise over package; the gpu package uses `backend: 'auto'` so the backend follows the project. (repo: docs/decisions.md T1)
- Q: Are Firefox/WebKit failures blocking? → A: Not until WART-51 merges; those jobs run but are non-gating. (repo: docs/decisions.md X13)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Who owns the test wasm build? → A: This ticket (first M1 ticket with a browser boundary test); output paths per X7. (author, within X7)
- Q: How do the handles reach a chart? → A: `extractData` → `ingest` per data object → `handle.set_datasets(handles)` → build, sequenced by WART-28. (repo: docs/decisions.md X3)
- Q: Changeset rules? → A: One changeset naming every published package touched, `minor` while 0.x. (repo: docs/decisions.md X12)
- Q: How does the spec reach the builder; test-build names and pipeline; feature name; how the fixture check runs (B1–B4)? → A: WART-56 owns the test build, the X15 fixture page, the `test-wasm` CI artifact and `check-no-fixtures` with npm `wabt`; `fixtures` is the only test feature. (repo: docs/decisions.md X15)
- Q: What does "succeeds" mean in the browser spec? → A: The handle's `len()`/`names()` match the input; accessors added. (repo: docs/decisions.md X14, junior default)
- Q: Unsupported shapes, row-mode paths, plain objects, clone, builder lifecycle, error mapping, exports, browser runs, limits, Date check, type labels, changeset, call order (B5, B6, C1–C12)? → A: As in *Implementation details (round 1)*. (repo: docs/decisions.md X14, junior default)
- Q: How do public-API tests pair the packages with the test wasm? → A: The fixture page's `vite.config.ts` `resolve.alias` maps each package's glue to `<pkg>.test.js`, then `init({ wasm })` with the test wasm; WART-56 owns the alias; WART-8 added to depends-on for the `createChart` smoke check. (repo: docs/decisions.md X7)
- Q: `createChart` smoke details, alias URL check, showing the fixture-check failure (round 2 B1–B3)? → A: As in the acceptance criteria. (repo: docs/decisions.md X14, junior default)
- Q: `len()`/`names()` semantics, conformance package and server command, Node import command, WART-11 fit (round 2 C1–C4)? → A: As in Scope and *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: How do WART-12's fixtures read a `DataSet`? → A: `DataSetHandle::as_dataset(&self) -> &DataSet`, `pub(crate)`. (author, from WART-12 round 2)
- Q: `buildWasm` wiping `outDir` and the features type (round 3 B1)? → A: Separate outDirs per package, flattened by `scripts/build-wasm-test.mjs`; `features` is an array; WART-4 unchanged. (author)
- Q: Pixel selector, alias pattern, `fixtures` feature declaration (round 3 C1–C3)? → A: As in *Round 3 details*. (junior default)
- Q: Which file holds the canvas/gpu `ingest` criterion (round 4 C1)? → A: `packages/api/tests/browser/ingest.spec.ts`. (junior default)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- WART-28 calls `ingest` once per data object and passes the handles to `handle.set_datasets(handles)` (X3).
- This PR also changes `scripts/check-dist.mjs` (the WART-5/WART-8 export list) to add `ChartSpecError`, `DataInput` and `ColumnInput`, and relies on WART-8's `pnpm check:ssr` and `tests/browser/helpers/pixels.ts`.

## Grooming log

### Round 1
- B1–B3 → X15: owns page, artifact, build (repo)
- B4 → X15 check-no-fixtures with npm wabt (repo)
- B5, B6 → junior guesses (junior default)
- C1–C12 → junior guesses (junior default)
- X7 restatement (coordinator): glue alias on the fixture page added to Scope; `createChart` smoke criterion; WART-8 added to depends-on

### Round 2
- B1–B3 → junior guesses (junior default)
- C1–C4 → junior guesses (junior default)
- `as_dataset()` added for WART-12 (author)
- Global: changeset already present (X12)
- Coordinator: cross-ticket effect recorded in Notes

### Round 3
- B1 → separate outDirs + flatten script, array features (author)
- C1–C3 → junior guesses (junior default)
- Assumptions made explicit

### Round 4
- C1 → ingest.spec.ts (junior default)
- Assumptions made explicit

### Round 5: READY
