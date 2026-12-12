import * as glue from '../wasm/canvas.js';
import {
  ChartSpecError,
  createChartFactory,
  createLoader,
  defineChart,
  histogram,
  line,
  register,
  VERSION,
  type Chart,
  type ChartDef,
  type ChartSpec,
  type ColumnInput,
  type DataInput,
  type DeepPartial,
  type InitOptions,
  type MakeHandle,
} from '@wasmchart/api';

const loader = /* @__PURE__ */ createLoader({
  defaultWasmUrl: () => new URL('./canvas.wasm', import.meta.url),
  glue,
});

/**
 * Loads the engine ahead of the first chart. Optional: charts load it on demand.
 * Pass `{ wasm }` to load the `.wasm` from somewhere other than next to this package;
 * that must happen before the first chart or `init()` call.
 */
export const init: (options?: InitOptions) => Promise<void> = loader.init;

const makeHandle: MakeHandle<typeof glue> = (wasm, canvas) => new wasm.Handle(canvas);

/**
 * Creates a chart in `el`: appends a canvas sized to `el` and draws once the engine is
 * loaded. The chart type must have been passed to `register()`, or this throws a
 * `ChartSpecError`. Returns at once; load, build and draw errors are reported with
 * `console.error`.
 */
export const createChart: (el: HTMLElement, spec: ChartSpec) => Chart = /* @__PURE__ */ createChartFactory({
  loader,
  makeHandle,
});

export {
  ChartSpecError,
  defineChart,
  histogram,
  line,
  register,
  VERSION,
  type Chart,
  type ChartDef,
  type ColumnInput,
  type DataInput,
  type DeepPartial,
  type InitOptions,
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
