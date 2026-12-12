---
id: WART-12
title: Add spec validation with path errors and generated TS types
status: ready
groomed: 2026-12-11, 6 rounds
tracker: https://linear.app/theboiler/issue/WART-12
depends-on: [WART-3, WART-4, WART-10, WART-11, WART-16, WART-56]
---

## Why
Stage 2 (Validate) of the pipeline. Users write specs by hand in JS; a typo or a wrong value must fail with an error naming the exact place (`series[1].data.ms: length 99, expected 100`), and the TypeScript types users see must be generated from the Rust structs so they never drift from what the engine accepts. Solved when a bad spec fails with a `ChartSpecError` carrying the right path, and changing a Rust spec field without regenerating fails CI.

## Scope
**In scope**
- `crates/wasmchart-core/src/spec/{mod.rs, common.rs, line.rs, histogram.rs, validate.rs}`: spec structs, `ChartSpec` enum, `Validate` trait.
- Path-aware deserialisation with the `serde_path_to_error` crate.
- Optional cargo feature `ts` on `wasmchart-core` that derives `Tsify` (crate `tsify-next`) on spec types; off by default, enabled only by `wasmchart-wasm`.
- `scripts/gen-spec-types.mjs` and root script `pnpm gen:types`, writing `packages/api/src/generated/spec.d.ts` (committed).
- Public TS types: `packages/api/src/index.ts` adds `export type * from './generated/spec'`; `packages/canvas/src/index.ts` and `packages/gpu/src/index.ts` each add `export type { ChartSpec, LineSpec, HistogramSpec, CommonSpec, AxisSpec, SeriesSpec, BinsSpec, BinMethod, ScaleKind, CurveKind, Normalize, ThemeName } from '@wasmchart/api'`; `scripts/check-dist.mjs`'s exact export list (WART-5/WART-8/WART-56) gains these 12 names. See Round 5 details.
- `packages/api/src/spec-examples.test-d.ts`: the plan's example specs type-checked against the generated types.
- `crates/wasmchart-wasm/src/spec.rs`: a generic `pub fn parse_spec<T: DeserializeOwned + Validate>(spec: JsValue, data: &[DataSet]) -> Result<T, SpecError>` (WART-28 reuses it in `build`), and two `#[cfg(feature = "fixtures")]` exports `fixture_parse_spec_line(spec: JsValue, datasets: Vec<DataSetHandle>) -> Result<(), JsValue>` / `fixture_parse_spec_histogram(...)` that return `undefined` on success and `{ path, message }` on failure. They exist only in the test wasm (X15), never in release builds, so they do not affect trimming.
- Uses `ChartSpecError` and the `DataInput` type from WART-56 (does not redefine them).

**Out of scope**
- Turning user data into columns and `extractData` (WART-56). Here the `data` fields arrive as `{ "$data": <index> }` slots and the `DataSet`s as a slice.
- The chart registry, `register()`, the "chart X is not registered" error (WART-28).
- Behaviour behind the fields: `legend`, `markers`, `color` (WART-31), `tooltip` (WART-38), `ariaLabel` (WART-41). Those tickets consume the fields defined here and never redefine or rename them; they may add cross-field or semantic rules in a `Validate` impl in their own module (X2).
- Applying defaults (each chart ticket does: WART-29/30 line, WART-33/34 histogram).
- Transforms (WART-29, WART-33).

## Behaviour
**Spec types**: this ticket owns every spec type, its name and its field-level validation strings (X2). Fields are the plan's examples plus the settled `grid`, `theme`, `tooltip`, `ariaLabel`, `legend`, `markers` and `color`. JSON keys camelCase, enum values kebab-case:
```rust
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum ChartSpec { Line(LineSpec), Histogram(HistogramSpec) } // TS types + native tests only, not browser dispatch

pub struct AxisSpec { field: Option<String>, scale: Option<ScaleKind>, label: Option<String>,
                      zero: Option<bool>, utc: Option<bool>, grid: Option<bool>,
                      normalize: Option<Normalize> }
pub enum ScaleKind { Linear, Log, Time }                    // "linear" | "log" | "time"
pub enum ThemeName { Light, Dark }                          // "light" | "dark"
// Shared top-level fields on every chart spec (flattened into LineSpec and HistogramSpec):
pub struct CommonSpec { title: Option<String>, theme: Option<ThemeName>,
                       tooltip: Option<bool>,      // default true (P20); consumed by WART-38
                       aria_label: Option<String> } // JSON `ariaLabel`; consumed by WART-41 (P21)
pub struct LineSpec { #[serde(flatten)] common: CommonSpec, x: AxisSpec, y: AxisSpec,
                      series: Vec<SeriesSpec>, curve: Option<CurveKind>,
                      legend: Option<bool>,       // P4; consumed by WART-31
                      markers: Option<bool> }     // P14; consumed by WART-31
pub struct SeriesSpec { id: String, name: Option<String>, data: DataSlot,
                        color: Option<String>,   // P8 override, hex; consumed by WART-31
                        markers: Option<bool> }  // P14 per-series override
pub enum CurveKind { Linear, Step, Monotone }
pub struct HistogramSpec { #[serde(flatten)] common: CommonSpec, data: DataSlot,
                           bins: Option<BinsSpec>, x: Option<AxisSpec>, y: Option<AxisSpec> }
pub enum BinsSpec { Method { method: BinMethod }, Count { count: u32 },
                    Width { width: f64 }, Thresholds { thresholds: Vec<f64> } } // hand-written Deserialize, see below
pub enum BinMethod { Sturges, Scott, FreedmanDiaconis }    // "freedman-diaconis"
pub enum Normalize { Count, Density, Percent }
pub struct DataSlot { #[serde(rename = "$data")] index: u32 } // placed by extractData (WART-56)
```
In TS, `DataSlot` is overridden (`#[tsify(type = "DataInput")]`, type from WART-56) so users see `data: DataInput`.

**Validation** — `trait Validate { fn validate(&self, data: &[DataSet]) -> Result<(), SpecError>; }` (`SpecError` from WART-11) returns the **first** error in document order:
- Unknown field → `<path>: unknown field "<name>"` (all structs `deny_unknown_fields`).
- Wrong type / bad enum value → serde_path_to_error path + serde message, e.g. ``x.scale: unknown variant `logg`, expected one of `linear`, `log`, `time` ``. serde's raw backtick text is kept for variant and type errors; only unknown-field messages are rewritten to `<path>: unknown field "<name>"`.
- `$data` index out of range of `data` → `<path>: internal data slot <i> missing` (a bug guard).
- Line: `x.field` and `y.field` required (`x.field: required`); `y.scale: "time"` → `y.scale: time scale is only supported on x`; `utc` set with a non-time scale → `x.utc: only valid with scale "time"` (when `x.scale` is omitted, `utc` is allowed only if the x column of every series is a Time column, since P11 then picks a time scale); duplicate series id → `series[2].id: duplicate id "api"`; each series' DataSet must contain `x.field` and `y.field` → `series[1].data: missing column "ms"`; `x.field`/`y.field` column of kind Str → `series[1].data.ms: expected a number or time column`; `series: []` is valid (empty chart); `normalize` on a line axis → `y.normalize: only valid for histograms`.
- Histogram: `data` must contain a numeric column `values` → `data: missing column "values"`; `bins.count ≥ 1`; `bins.width` finite and > 0; `bins.thresholds` finite, strictly increasing, length ≥ 2; `x.normalize` → `x.normalize: only valid on y`; `x.scale`/`y.scale` other than linear → `x.scale: histograms support only "linear"`.
- Length mismatches inside one data object are reported by WART-11 with the same path format.
- `series[i].color`: `#rgb`, `#rrggbb` or `#rrggbbaa` (case-insensitive), else `series[0].color: expected a hex colour like "#0072B2"`. Parsed by `SeriesSpec::color() -> Option<Color>` (WART-16 `Color`).
- `ariaLabel`: any string; an empty string is allowed (WART-41 then falls back to the title, P21).
- Defaults: omitted fields stay `None`, except the shared ones this ticket owns, exposed as accessors on `CommonSpec`: `tooltip()` → `true` when omitted (P20); `aria_label()` → `Option<&str>` (no default; WART-41 applies the title / generated-name fallback, P21); `theme()` → `Light` when omitted (P6). All other defaults are applied by the chart tickets.
- Note: `deny_unknown_fields` does not work together with `#[serde(flatten)]`; reject unknown top-level keys with an explicit known-key check in `validate` (same error text).

**Errors in JS**: the wasm parse functions return `{ path, message }`; WART-28 converts that inline into `ChartSpecError(path, message)`. This ticket's TS changes are the generated types, its tests, the type re-exports in the three `index.ts` files and the `check-dist.mjs` export list (Round 5 details).

**Authority (X2)**: the type names and error strings in this ticket are authoritative (`BinsSpec`, `data: missing column "values"`, `series[0].color: expected a hex colour like "#0072B2"`). Where WART-31/33/34 currently say otherwise, those tickets are being corrected; do not edit them in this PR and do not follow them.

**Parsing and error order (round 1)**
1. Top-level unknown keys are checked on the raw `serde_json::Value` (converted from the `JsValue` with `serde-wasm-bindgen` in the wasm crate; native tests start from `serde_json::Value`) before typed deserialisation, because `deny_unknown_fields` does not work with `flatten`: message `<key>: unknown field "<key>"`. Nested structs (`x`, `y`, `series[i]`) keep `deny_unknown_fields`; their serde message is rewritten to the same format with the full path (`x.labell: unknown field "labell"`). `bins` is the exception: its own `Deserialize` reports `bins: unknown field "<k>"` (below).
2. Typed deserialisation through `serde_path_to_error`: serde errors win over validation errors.
3. `Validate` rules in the order they are listed in this section: x/y rules (per axis, x then y: `field`, `scale`, `utc`, `normalize`), then series by index (id, then columns: x missing, x kind, y missing, y kind; then color), then the rest. Histogram: `data` rules, then `bins`, then x (`normalize`, `scale`), then y (`scale`). For `utc` with `scale` omitted and `series: []`, `utc` is allowed.
- `BinsSpec` has a hand-written `Deserialize` owned by this ticket (WART-33 adds only semantic rules). `bins: null` means omitted (`None`). For any other value, errors come in this order, the first one wins:
  1. Not an object → serde's `invalid type` error at path `bins` (e.g. `bins: invalid type: string "x", expected a bins object`).
  2. Unknown keys, in document order → `bins: unknown field "<k>"` (the first unknown key is reported).
  3. Exactly one of `method`, `count`, `width`, `thresholds` must be present; zero or more than one → `bins: expected one of method, count, width or thresholds`.
  4. Per-key type errors from serde at `bins.<key>` (e.g. a non-integer or negative `count` → serde's u32 message at `bins.count`; an unknown `method` → serde's unknown-variant message at `bins.method`).
- Bins messages: `bins.count: must be at least 1`; `bins.width: must be finite and greater than 0`; `bins.thresholds: must be finite and strictly increasing`; `bins.thresholds: needs at least 2 values`.
- Unlisted rules are not validated: empty `id`, empty `x.field`, empty `name`, `title`, `label` are accepted.
- Histogram: `data` is required (non-optional). A `values` column of kind Time counts as numeric; a Str column → `data.values: expected a number or time column`. `x.field`/`y.field` on a histogram are accepted and ignored.

**Plan examples** (used verbatim by native tests, with `data` replaced by `{ "$data": n }`, and by `spec-examples.test-d.ts` with real `DataInput` columns):
```json
{ "type": "line", "title": "p95 latency",
  "x": { "field": "t", "scale": "time" }, "y": { "field": "ms", "label": "ms", "zero": true },
  "series": [ { "id": "api", "name": "API", "data": { "t": [], "ms": [] } },
              { "id": "db",  "name": "DB",  "data": { "t": [], "ms": [] } } ],
  "curve": "monotone" }
{ "type": "histogram", "data": { "values": [] }, "bins": { "method": "freedman-diaconis" },
  "x": { "label": "Response time (ms)" }, "y": { "label": "Requests", "normalize": "count" } }
```

**Type generation**: `pnpm gen:types` does a throwaway build of `wasmchart-wasm` with features `canvas,ts` through WART-4's pipeline into a temp dir (never released). tsify's derive emits the declarations as `typescript_custom_section`s; if they do not appear in the `.d.ts`, add `crates/wasmchart-wasm/src/ts_types.rs` (`#[cfg(feature = "ts")]`) with a dummy `#[wasm_bindgen]` export taking `wasmchart_core::spec::AllSpecs` (a core alias `pub type AllSpecs = ChartSpec;`), so the whole word `ChartSpec` never appears in wasm `.rs` files (WART-28's check). The script copies the declarations of this allowlist into `packages/api/src/generated/spec.d.ts`: `ChartSpec`, `LineSpec`, `HistogramSpec`, `CommonSpec`, `AxisSpec`, `SeriesSpec`, `BinsSpec`, `BinMethod`, `ScaleKind`, `CurveKind`, `Normalize`, `ThemeName`. `DataSlot` is not exported. The file starts with `// generated by scripts/gen-spec-types.mjs, do not edit` and `import type { DataInput } from '../data/columns';`. Every `Option<T>` field carries `#[tsify(optional)]` so it renders as `field?: T`; flattened `CommonSpec` renders as an intersection, and the excess-property checks in `spec-examples.test-d.ts` must pass on it. `///` doc comments become TSDoc. Versions are pinned through `Cargo.lock` and WART-4's wasm-bindgen pin (C4).

**Round 2 details**
- **Fixture inputs**: `fixture_parse_spec_*` read each handle's `DataSet` through WART-56's `DataSetHandle::as_dataset(&self) -> &DataSet` (`pub(crate)`). The exports consume the handles; the browser test builds fresh handles per call through the WART-56 builder and hand-writes the `{ "$data": 0 }` / `{ "$data": 1 }` slots. Native tests build `DataSet`s directly. In both, the line example's `t` is an empty Time column and `ms` an empty F64 column.
- **`utc` vs missing column**: x/y rules run first; the `utc` check treats a missing column as "not Time" and reports `x.utc: only valid with scale "time"`.
- **Drift step**: a step in WART-10's existing required job; no repository-settings change.
- `LineSpec`/`HistogramSpec` deserialise with the flattened `CommonSpec` plus the explicit top-level key check. The four bins value rules (count, width, thresholds ×2) stay here; WART-33 adds only rules unique to it.

**Round 3 details**
- **Non-finite numbers**: JSON and `serde-wasm-bindgen` cannot carry NaN/Infinity: a JS `NaN`/`Infinity` arrives as `null` and fails with serde's invalid-type message at `bins.width` (or `bins.thresholds[i]`). The "finite" half of those rules is therefore unreachable from JS; tests cover `width: 0` and `-1`, and no non-finite case.
- **`type` key**: always in the top-level known-key list and ignored by `LineSpec`/`HistogramSpec` validation; the `fixture_parse_spec_*` exports do not check its value. `ChartSpec` parsing (native tests, TS generation) uses serde's tag errors.
- **Other axis messages**: `x.normalize: only valid for histograms` on a line chart; `y.utc: only valid with scale "time"` (the y check always needs an explicit `time` scale, which itself is rejected on y). Rule order: x then y.
- **Thresholds order**: length first (`bins.thresholds: needs at least 2 values`), then finite/strictly increasing.
- **Slot path**: `series[1].data: internal data slot 5 missing`; for a histogram `data: internal data slot 5 missing`.
- `null` for any other `Option` field is accepted as `None`, not tested or documented.
- "Numeric" means F64 or Time (WART-11's kinds). Two series may share a `$data` index. Tests use only JSON-representable numbers.

**Round 4 details**
- **Missing required fields**: serde's missing-field errors are rewritten to `<parent path joined with field>: required`: `x: required`, `y: required`, `series: required` (line), `data: required` (histogram), `series[0].id: required`, `series[0].data: required`. At the root the path is just the field name.
- **Per-series order**: document order: `id` (duplicate), then `data` columns, then `color`.
- `x.utc` with any explicit non-time scale (`linear` or `log`) → `x.utc: only valid with scale "time"`. On a histogram, `utc` and `grid` are accepted and ignored.
- `series[i].color` is checked in `validate` (not a custom `Deserialize`), so serde errors still win. A `series: []` line spec still needs `x.field`/`y.field`. `bins: {}` → `bins: expected one of method, count, width or thresholds`. Native tests start from `serde_json::Value` with `DataSet::from_columns`. The CI-drift demonstration is noted in the PR, not committed.

**Round 5 details**
- **Public types (B1)**: `packages/api/src/index.ts` adds `export type * from './generated/spec'`. `spec.d.ts` stays in `packages/api/src/generated/` and is bundled into each package's `dist/index.d.ts` by tsup's `dts.resolve` (WART-3); it is not copied into `dist`. WART-5 replaced WART-3's `export * from '@wasmchart/api'` in the package entries with an explicit named list, checked exactly by `check-dist.mjs`. So, following WART-56's pattern, `packages/canvas/src/index.ts` and `packages/gpu/src/index.ts` each add `export type { ChartSpec, LineSpec, HistogramSpec, CommonSpec, AxisSpec, SeriesSpec, BinsSpec, BinMethod, ScaleKind, CurveKind, Normalize, ThemeName } from '@wasmchart/api'`, and this PR adds those 12 names to the exact export list in `scripts/check-dist.mjs`.
- **Line axis order (C1)**: per axis, x then y, check `field` (required), then `scale` (`y.scale: "time"`), then `utc`, then `normalize`. All of x's rules come before any of y's. Example: invalid `x.utc` and missing `y.field` → `x.utc: only valid with scale "time"`.
- **Series column order (C2)**: within one series, x missing, then x kind, then y missing, then y kind.
- **Histogram order (C3)**: `data` rules (slot, missing `values`, `values` kind), then the `bins` value rules, then x (`normalize`, then `scale`), then y (`scale`).
- `tsify-next`, `serde_path_to_error`, `serde-wasm-bindgen` and `serde_json` are approved dependencies, latest compatible versions, pinned through `Cargo.lock` (C4).
- If `tsify-next` cannot express the flattened `CommonSpec` as an intersection, fall back to a hand-written `#[tsify(type = ...)]` (see Notes).

## API
`ChartSpec`, `LineSpec`, `HistogramSpec`, `AxisSpec`, `SeriesSpec`, `BinsSpec` and the string unions become public TS types exported from both packages. Not breaking (nothing public yet). The `ts` feature stays off by default, so `cargo tree -p wasmchart-core` (default features) shows no `wasm-bindgen`.

## Acceptance criteria
- [ ] `cargo test -p wasmchart-core` passes with ≥ 1 test per validation rule above, each asserting the exact error string.
- [ ] Deserialising the plan's two example specs (line with two series; histogram with `freedman-diaconis`), plus `theme: 'dark'`, `y: { grid: false }`, `tooltip: false` and `ariaLabel: 'Latency'`, succeeds natively; omitted `tooltip` reads as `true` via `CommonSpec::tooltip()`; `tooltip: 'no'` fails with path `tooltip`; an unknown top-level key `titel` fails with `titel: unknown field "titel"`.
- [ ] A required CI step `pnpm gen:types && git diff --exit-code packages/api/src/generated && test -z "$(git status --porcelain packages/api/src/generated)"` (added as a step to WART-10's existing required job in this PR) fails when a Rust spec field is renamed without regenerating (demonstrated on a throwaway commit, noted in the PR).
- [ ] `tsc --noEmit -p packages/api` passes on `spec-examples.test-d.ts`, which also contains `// @ts-expect-error` lines for a misspelt field, a wrong enum value and `theme: 'blue'`.
- [ ] Browser spec `packages/api/tests/browser/spec.spec.ts` (X15 fixture page, raw exports from `<pkg>.test.js`; both packages): `fixture_parse_spec_line` on the plan's line example with `x.scale: "logg"` returns `{ path: 'x.scale', message: 'unknown variant `logg`, expected one of `linear`, `log`, `time`' }` (the native test asserts the same string), and on the valid example returns `undefined`.
- [ ] Tests for `legend: true`, `markers: false`, `series[0].markers: true`, `series[0].color: '#E69F00'` accepted and `series[0].color: 'orange'` rejected with the exact string above.
- [ ] After `pnpm build`, `packages/canvas/dist/index.d.ts` (and the gpu one) declares `LineSpec` and `HistogramSpec`, and `pnpm check:dist` passes (no `@wasmchart/api` string; export list includes the 12 spec type names).
- [ ] Native tests pin the multi-violation order with exact strings: line `x.utc: true` with `x.scale: "linear"` plus missing `y.field` → `x.utc: only valid with scale "time"`; a series whose `x` and `y` columns are both missing → `series[0].data: missing column "<x.field>"`; `x` column Str and `y` missing → `series[0].data.<x.field>: expected a number or time column`; histogram `x.normalize` plus `x.scale: "log"` → `x.normalize: only valid on y`; histogram missing `values` plus `bins.count: 0` → `data: missing column "values"`.
- [ ] `cargo tree -p wasmchart-core -e normal` shows no `wasm-bindgen`, `web-sys`, `js-sys`, `tsify-next`.

## Testing
Native table-driven tests in `crates/wasmchart-core/src/spec/tests.rs`; type tests with `tsc`; boundary test as a Playwright spec run in the four root Playwright projects `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit` (T1, root `playwright.config.ts` from WART-10); `firefox` and `webkit` are non-gating until WART-51 (X13). No wasm-bindgen-test job in M1.

## Definition of done
- [ ] Acceptance criteria pass in CI (drift check added to the CI workflow from WART-10)
- [ ] One changeset naming `@wasmchart/canvas` and `@wasmchart/gpu`, bump `minor`, for the new public types (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Where do TS types come from? → A: Rust spec structs via tsify; one source of truth. (repo: docs/architecture-plan.html, "Type source")
- Q: Does the core crate stay free of wasm-bindgen? → A: Yes; tsify sits behind an off-by-default `ts` feature. (repo: docs/decisions.md D1 / author)
- Q: Package names? → A: `@wasmchart/canvas`, `@wasmchart/gpu`. (repo: docs/decisions.md D3)
- Q: Time scale `utc` option? → A: `x: { scale: 'time', utc: true }`; local by default. (repo: docs/decisions.md D6)
- Q: Default x scale when omitted? → A: `time` if the x column is a time column, else `linear`; applied by WART-29, which is why `utc` is accepted without an explicit `scale` for time columns. (repo: docs/decisions.md P11)
- Q: Theme field? → A: `theme?: 'light' | 'dark'`, no per-token overrides; added here so WART-20 need not edit the spec. (repo: docs/decisions.md P6)
- Q: Gridline fields? → A: `x.grid` and `y.grid` booleans; added here so WART-19 need not edit the spec. (repo: docs/decisions.md P5)
- Q: Where are defaults (curve, zero, normalize, bins) applied? → A: In the chart tickets; values are P9, P10, P15, P19. (repo: docs/decisions.md P9/P10/P15/P19)
- Q: Which ticket owns spec types and names? → A: This one owns every spec type, name and field-level error string; later tickets add only cross-field/semantic rules in their own `Validate` impl; charts get `&[DataSet]` and series *i* finds its columns through its `DataSlot` index. (repo: docs/decisions.md X2)
- Q: Are `legend`, `markers` and `series[i].color` defined here? → A: Yes, under X2; semantics in WART-31 (P4, P8, P14). (repo: docs/decisions.md X2/P4/P8/P14)
- Q: Colour string format? → A: Hex only (`#rgb`, `#rrggbb`, `#rrggbbaa`); the core does not parse CSS colour names. (author)
- Q: Who defines the shared `tooltip` and `ariaLabel` fields? → A: This ticket, top-level on every chart spec in `CommonSpec`, with `tooltip` defaulting to `true` and `ariaLabel` having no default; WART-38 and WART-41 only consume them. (author)
- Q: Tooltip default and accessible-name rule? → A: Tooltip on unless `tooltip: false` (hover events still fire); name = `ariaLabel`, else title, else a generated name. (repo: docs/decisions.md P20/P21)
- Q: Report all errors or the first? → A: The first, in document order; `ChartSpecError` has one path. (author)
- Q: Unknown fields? → A: Rejected with a path, to catch typos. (author)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Where do browser specs live and which projects run them? → A: One root `playwright.config.ts` (WART-10) with exactly four projects; specs under `packages/*/tests/**/*.spec.ts`, `examples/**/tests/**/*.spec.ts` or `tests/browser/**`; no ticket adds projects; specs parametrise over package; the gpu package uses `backend: 'auto'` so the backend follows the project. (repo: docs/decisions.md T1)
- Q: Are Firefox/WebKit failures blocking? → A: Not until WART-51 merges; those jobs run but are non-gating. (repo: docs/decisions.md X13)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Which wasm do browser tests load? → A: The test build `packages/conformance/wasm/{canvas,gpu}.test.wasm` (feature `fixtures`, built by `pnpm build:wasm:test`, from WART-56), loaded by importing its `<pkg>.test.js` glue on the X15 fixture page for raw `fixture_*` exports; public-API tests use the page's glue alias and `init({ wasm })` (X7). (repo: docs/decisions.md X7, X15)
- Q: Changeset rules? → A: One changeset naming every published package touched, `minor` while 0.x. (repo: docs/decisions.md X12)
- Q: Which strings/names win when WART-31/33/34 disagree? → A: This ticket's, under X2; the coordinator corrects the other tickets. (repo: docs/decisions.md X2)
- Q: What do the parse exports return and are they shipped? → A: `fixtures`-only exports returning `undefined` on success; validation receives the DataSets as handles. (author)
- Q: How do specs reach raw exports in browser tests? → A: Through the X15 fixture page and the `<pkg>.test.js` glue. (repo: docs/decisions.md X15)
- Q: serde_json in core? → A: Yes, a runtime dependency (X17); core also uses `serde_path_to_error`; the wasm crate uses `serde-wasm-bindgen`. (repo: docs/decisions.md X17)
- Q: `Color` for `SeriesSpec::color()`? → A: WART-16's `Color`; WART-16 added to depends-on. (author)
- Q: tsify emission mechanism, allowlist, optional fields, generated imports (B3, B4)? → A: As in *Type generation*. (repo: docs/decisions.md X14, junior default)
- Q: Plan examples, error order, bins messages, unlisted rules, histogram column kinds, unknown-key mechanism (B5, B6, C1–C5)? → A: As in *Parsing and error order* and *Plan examples*. (repo: docs/decisions.md X14, junior default)
- Q: Drift check robustness and proof (C7, C8)? → A: Required step with `git diff` plus `git status --porcelain`; a PR note with the CI run link is the proof. (repo: docs/decisions.md X14, junior default)
- Q: Where is the TS throw wrapper (C11)? → A: None in this ticket: WART-28 converts `{ path, message }` to `ChartSpecError` inline, so `packages/api/src/spec.ts` and `parseSpecOrThrow` are dropped. (author, from M2/M3 round 2)
- Q: Who owns `BinsSpec` deserialisation and its error precedence? → A: This ticket: hand-written `Deserialize`; `null` = omitted; non-object `invalid type` at `bins`, then unknown keys in document order, then the exactly-one check, then per-key type errors. WART-33 adds only semantic rules. (author, from M2/M3 round 2)
- Q: Quote style of serde messages (round 2 B1)? → A: serde's backtick text kept for variant and type errors; only unknown-field messages are rewritten. (author)
- Q: How do the fixtures read `DataSet`s from handles (round 2 B2)? → A: `DataSetHandle::as_dataset()` (`pub(crate)`, listed in WART-56); handles are consumed. (author)
- Q: Datasets in tests, `utc` vs missing column (round 2 B3, C1)? → A: As in *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: `{ count: 1.5 }` (round 2 C2)? → A: Per-key serde error at `bins.count`, from the hand-written `BinsSpec` `Deserialize`. (author)
- Q: Drift step placement (round 2 C3)? → A: A step in WART-10's existing required job; no settings change. (author)
- Q: Do the four bins value rules stay here? → A: Yes; WART-33's `validate_bins` holds only rules unique to it. (author)
- Q: NaN/Infinity in finite rules, `type` key, x.normalize / y.utc messages, thresholds order, slot path, null Options (round 3 B1, B2, C1–C4)? → A: As in *Round 3 details*. (junior default)
- Q: Missing required field path/message (round 4 B1)? → A: `<path>: required`. (author, junior default)
- Q: Order of per-series rules (round 4 C1)? → A: id, then data columns, then color (document order). (author)
- Q: `x.utc` with log/linear; histogram `utc`/`grid` (round 4 C2, C3)? → A: Rejected for any explicit non-time scale; accepted and ignored on histograms. (junior default)
- Q: Which files make the spec types public, and is `spec.d.ts` copied (round 5 B1)? → A: `packages/api/src/index.ts` adds `export type * from './generated/spec'`; `spec.d.ts` stays in `src/generated/` and is bundled by tsup `dts.resolve`, not copied. Canvas and gpu re-export the 12 names explicitly from `@wasmchart/api` and `check-dist.mjs`'s export list gains them, because WART-5 replaced the wildcard re-export with an exact list. Criterion: `dist/index.d.ts` declares `LineSpec` and `HistogramSpec`; `check:dist` passes. (author; explicit re-export added in drafting to match WART-5)
- Q: Line x/y rule interleaving (round 5 C1)? → A: Option (a): per axis, x then y: field, scale, utc, normalize. (author)
- Q: Column check order within a series (round 5 C2)? → A: x missing, x kind, y missing, y kind. (author)
- Q: Histogram multi-violation order (round 5 C3)? → A: data rules, then bins, then x (normalize, scale), then y (scale). (author)
- Q: Round 5 assumptions (dependencies pre-approved, `data` before `bins`, tsify intersection fallback)? → A: Correct as stated. (author)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- WART-2's "no wasm-bindgen in core" check must run with default features; adjust it in this PR if needed.
- If `tsify-next` cannot emit a type (e.g. `BinsSpec` with its hand-written `Deserialize`), write that one type's TS by hand with `#[tsify(type = "...")]` and cover it in `spec-examples.test-d.ts`.

## Grooming log

### Round 1
- B1 conflicting strings with WART-31/33/34 → WART-12 authoritative, others corrected by coordinator (repo: X2)
- B2 parse exports → fixtures-only, `undefined` on success, DataSets as handles (author)
- B3 tsify emission → custom sections, fallback dummy export via `AllSpecs` alias (junior default)
- B4 allowlist/imports/optional → as guessed (junior default)
- B5 plan examples → pinned verbatim in the ticket (junior default)
- B6 error order → serde first, then listed rules (junior default)
- C1–C5, C7–C11 → junior guesses written into the body (junior default)
- C6 `Color` dependency → WART-16 added to depends-on (author)

### Round 2
- From M2/M3 round 2 (before the M1 round-2 batch): `parseSpecOrThrow` / `packages/api/src/spec.ts` dropped, WART-28 converts errors inline (author)
- From M2/M3 round 2: `BinsSpec` hand-written `Deserialize` with the error precedence spelled out; `null` = omitted (author)
- B1 quote style → backticks kept except unknown field (author)
- B2 handles → `as_dataset()` on WART-56's handle, consumed (author)
- B3 test datasets → junior guess (junior default)
- C1 → junior guess; C2 → hand-written BinsSpec; C3 → step in existing job (author)
- Bins value rules stay in WART-12 (author)

### Round 3
- B1 non-finite → arrives as null, serde error; finite half untested (junior default)
- B2 `type` key → known key, value unchecked by fixtures (junior default)
- C1–C4 → junior guesses (junior default)

### Round 4
- B1 → `<path>: required` (author)
- C1 → id, data columns, color (author)
- C2, C3 → junior guesses (junior default)

### Round 5
- B1 public types → `export type *` in `packages/api/src/index.ts`; bundled, not copied; dist criterion added. Canvas/gpu explicit re-exports and `check-dist` list added because WART-5's exact export list replaced the wildcard. (author; drafting correction)
- C1 → per axis x then y: field, scale, utc, normalize. (author)
- C2 → x missing, x kind, y missing, y kind. (author)
- C3 → data, bins, x (normalize, scale), y (scale). (author)
- Assumptions → confirmed, written into Round 5 details. (author)

### Round 6: READY
