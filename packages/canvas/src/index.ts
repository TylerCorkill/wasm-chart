import * as glue from '../wasm/canvas.js';
import {
  ChartSpecError,
  createChartFactory,
  createInit,
  createLoader,
  defineChart,
  defineElementFor,
  histogram,
  isSupported,
  line,
  probeCanvas2d,
  register,
  registerHooks,
  VERSION,
  warnPage,
  type Backend,
  type Chart,
  type ChartDef,
  type ChartSpec,
  type ColumnInput,
  type DataInput,
  type DeepPartial,
  type InitOptions,
  type MakeHandle,
  type WasmChartElement,
  type WasmChartEventMap,
} from '@wasmchart/api';
import { PKG_ID } from './pkg-id';

const loader = /* @__PURE__ */ createLoader({
  defaultWasmUrl: () => new URL('./canvas.wasm', import.meta.url),
  glue,
});

// Everything the shared code needs from this package: what `isSupported()` probes and what
// `init({ gpu })` does. Internal; not part of the public API.
registerHooks({
  probe: async () => probeCanvas2d(),
  initGpu: (gpu) => {
    if (gpu !== undefined) warnPage('W040', 'init({ gpu }) is ignored by @wasmchart/canvas');
  },
});

/**
 * Loads the engine ahead of the first chart. Optional: charts load it on demand.
 * Pass `{ wasm }` to load the `.wasm` from somewhere other than next to this package;
 * that must happen before the first chart or `init()` call. `{ warnings: false }` turns
 * the SDK's warnings off. `{ gpu }` belongs to `@wasmchart/gpu` and is ignored here with
 * warning W040, so code can switch packages without changing its `init` call.
 */
export const init: (options?: InitOptions) => Promise<void> = /* @__PURE__ */ createInit(loader);

const makeHandle: MakeHandle<typeof glue> = (wasm, canvas) => new wasm.Handle(canvas);

/**
 * Creates a chart in `el`: appends a canvas sized to `el` and draws once the engine is
 * loaded. The chart type must have been passed to `register()`, or this throws a
 * `ChartSpecError`. Returns at once; load, build and draw errors are reported with
 * `console.error`. The chart fills the content box of `el` and follows it (and the device
 * pixel ratio) as it changes; `el` needs a definite size and no padding.
 */
export const createChart: (el: HTMLElement, spec: ChartSpec) => Chart = /* @__PURE__ */ createChartFactory({
  loader,
  makeHandle,
});

/**
 * Defines the `<wasm-chart>` element (default tag `wasm-chart`) so a page can draw charts with a
 * tag: set `el.spec` (and `el.data`) as JS properties. Importing `@wasmchart/canvas/element` does
 * this for the default name. Does nothing on a server. If the name is already taken by another
 * wasmchart package or library, it logs warning W060 and skips; pass another name to register
 * under a different tag: `defineElement('my-chart')`. A warning printed while the entry is
 * imported cannot be silenced with `init({ warnings: false })`: define under another name instead.
 */
export const defineElement = (name?: string): void => defineElementFor({ pkg: PKG_ID, createChart }, name);

export {
  ChartSpecError,
  defineChart,
  histogram,
  isSupported,
  line,
  register,
  VERSION,
  type Backend,
  type Chart,
  type ChartDef,
  type ColumnInput,
  type DataInput,
  type DeepPartial,
  type InitOptions,
  type WasmChartElement,
  type WasmChartEventMap,
};

export type {
  AxisSpec,
  BinMethod,
  BinsSpec,
  ChartSpec,
  CommonSpec,
  CurveKind,
  HistogramSpec,
  LineSpec,
  Normalize,
  ScaleKind,
  SeriesSpec,
  ThemeName,
} from '@wasmchart/api';

export type {
  ChartItem,
  ChartLeaveEvent,
  ChartPointerEvent,
  HistogramBin,
  LineDatum,
} from '@wasmchart/api';
