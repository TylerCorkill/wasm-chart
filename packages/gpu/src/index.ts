import * as glue from '../wasm/gpu.js';
import {
  ChartSpecError,
  createChartFactory,
  createLoader,
  VERSION,
  type Chart,
  type ColumnInput,
  type DataInput,
  type MakeRenderer,
} from '@wasmchart/api';
import { wrapGpuInit, type InitOptions } from './gpu-init';

const loader = /* @__PURE__ */ wrapGpuInit(
  /* @__PURE__ */ createLoader({
    defaultWasmUrl: () => new URL('./gpu.wasm', import.meta.url),
    glue,
  }),
);

/**
 * Loads the engine ahead of the first chart. Optional: charts load it on demand.
 * Pass `{ wasm }` to load the `.wasm` from somewhere other than next to this package, and
 * `{ gpu: { backend } }` to choose WebGPU or WebGL2; both must come before the first chart or
 * `init()` call.
 */
export const init: (options?: InitOptions) => Promise<void> = loader.init;

// gpu_handle_new creates the page's single device on its first call, so calls run one at a
// time: a second chart waits for the first device instead of creating its own.
let handleQueue: Promise<unknown> = Promise.resolve();

// The handle is kept alive with its canvas: dropping it would drop the WebGPU surface.
// Update/destroy arrive in WART-36.
const makeRenderer: MakeRenderer<typeof glue> = async (wasm, canvas) => {
  const created = handleQueue.then(() => wasm.gpu_handle_new(canvas));
  handleQueue = created.catch(() => undefined);
  const handle = await created;
  handle.render();
  canvas.dataset.wasmchartBackend = handle.backend();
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
