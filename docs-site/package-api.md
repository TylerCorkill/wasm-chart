# Package API

What `@wasmchart/canvas` exports. `@wasmchart/gpu` exports exactly the same names with the same types (CI checks it), so every snippet works with either import.

## `createChart`

`createChart(el, spec)` creates a chart in `el`: it appends a canvas sized to `el` and draws once the engine is loaded, and returns a [chart handle](/handle-api) at once. The chart type must have been passed to `register()`, or it throws a [`ChartSpecError`](#chartspecerror). Load, build and draw errors are reported with `console.error`. The chart fills the content box of `el` and follows it; `el` needs a definite size and no padding. See [Getting started](/getting-started#draw-a-chart) for the example.

## `register`

`register(...defs)` makes chart types available to `createChart`. Only registered types can be created, which is what lets a [build plugin](/trimming) remove the others. Registering the same object twice does nothing. `register(line)` and `register(line, histogram)` both work.

## `line`

The line chart type: `register(line)` before creating a chart with `type: 'line'`. See [Line chart](/line-chart).

## `histogram`

The histogram chart type: `register(histogram)` before creating a chart with `type: 'histogram'`. See [Histogram](/histogram).

## `init`

`init(options?)` loads the engine ahead of the first chart and returns a promise. It is optional: charts load the engine on demand.

<<< @/examples/package-init.ts

<LiveExample name="package-init" />

### `InitOptions`

| Option | |
| --- | --- |
| `wasm` | Where to load the `.wasm` from (`string`, `URL`, `Response` or `ArrayBuffer`), instead of next to the package. Must be set before the first chart or `init()` call. |
| `warnings` | `false` turns the SDK's [warnings](/warnings) off. |
| `gpu` | `{ backend: 'auto' \| 'webgpu' \| 'webgl2' }`, for `@wasmchart/gpu` only: `'auto'` (the default) tries WebGPU and falls back to WebGL2. Set it before the first chart; later calls are ignored with warning W041. `@wasmchart/canvas` ignores it with warning W040, so code can switch packages without changing its `init` call. |

The [large-data example](/getting-started#when-to-use-wasmchart-gpu) shows `init({ gpu })` with `@wasmchart/gpu`.

## `isSupported`

`isSupported()` resolves to whether charts can be drawn here: it needs a DOM and WebAssembly, then `@wasmchart/canvas` checks for a 2D canvas, and `@wasmchart/gpu` for WebGPU or WebGL2. It never throws, never loads the engine, and is not remembered.

<<< @/examples/package-is-supported.ts

<LiveExample name="package-is-supported" />

## `defineElement`

`defineElement(name?)` defines the [`<wasm-chart>` element](/wasm-chart-element) (default tag `wasm-chart`); importing `@wasmchart/canvas/element` does it for the default name. It does nothing on a server. If the name is taken by the other wasmchart package or by another library it logs warning W060 and skips.

<<< @/examples/package-define-element.ts

<LiveExample name="package-define-element" />

## `ChartSpecError`

Thrown when a call is rejected: `createChart` with an unregistered chart type, `update` with something that is not an object, `setData` with an unknown series id, and `update`, `setData` or `<wasm-chart>`'s `spec` with a spec or data the engine rejects. `path` names the offending part of the spec (for example `series[0].data.x[3]`) and `detail` says what is wrong; `message` joins them. A spec that is wrong when the chart is first created is reported with `console.error`, because the engine loads after `createChart` has returned.

<<< @/examples/package-spec-error.ts

<LiveExample name="package-spec-error" />

## `VERSION`

The version of the package that is running, as a string.

<<< @/examples/package-version.ts

<LiveExample name="package-version" />

## `defineChart`

`defineChart(type, getBuild, { a11yName })` builds a chart type from a wasm build export. Only the first-party charts use it: the engine is Rust, and a new chart type needs a Rust `ChartKind` (see `docs/adding-a-chart.md` in the repository). Applications use `line` and `histogram`.

## Types

### `ChartDef`

What `line`, `histogram` and `defineChart` return: `{ type, a11yName, marker, getBuild }`. Pass it to `register`. `marker` is the string `wasmchart:chart:<type>` that the [trimming plugins](/trimming) look for.

### `Backend`

`'canvas2d' | 'webgpu' | 'webgl2'`: the type of [`chart.backend`](/handle-api#backend).

### `DataInput`

How data goes into a spec: an object of columns, `{ x: [..], y: [..] }`, or an array of row objects, `[{ x: 1, y: 2 }, ...]`.

### `ColumnInput`

One column: a `Float64Array`, or an array-like of numbers (`null` and `undefined` are missing values), of `Date`s (a time column) or of strings (a category column).

### `DeepPartial`

The argument type of [`chart.update`](/handle-api#update): the spec with every key optional, recursively, except that arrays and typed arrays stay whole.

The spec types (`ChartSpec`, `LineSpec`, `HistogramSpec`, `AxisSpec`, `SeriesSpec`, `CommonSpec`, `BinsSpec` and the rest) are in the [spec reference](/spec-reference); the event types are on the [handle API](/handle-api#on) page; `WasmChartElement` and `WasmChartEventMap` are on the [`<wasm-chart>`](/wasm-chart-element) page.
