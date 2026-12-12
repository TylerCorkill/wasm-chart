import * as glue from '../wasm/canvas.js';
import {
  createChartFactory,
  ChartSpecError,
  createLoader,
  VERSION,
  type Chart,
  type ColumnInput,
  type DataInput,
  type InitOptions,
  type MakeRenderer,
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

// Draws once. Nothing keeps the handle yet (update/destroy arrive in WART-36), so its
// wasm memory is freed right away.
const makeRenderer: MakeRenderer<typeof glue> = (wasm, canvas) => {
  const handle = new wasm.Handle(canvas);
  try {
    handle.render();
  } finally {
    handle.free();
  }
};

/**
 * Creates a chart in `el`: appends a canvas sized to `el` and draws once the engine is
 * loaded. Returns at once; load and draw errors are reported with `console.error`.
 */
export const createChart: (el: HTMLElement, spec: object) => Chart = /* @__PURE__ */ createChartFactory({
  loader,
  makeRenderer,
});

export { ChartSpecError, VERSION, type Chart, type ColumnInput, type DataInput, type InitOptions };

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
