import * as glue from '../wasm/gpu.js';
import {
  ChartSpecError,
  createChartFactory,
  createLoader,
  defineChart,
  defineElementFor,
  histogram,
  isSupported,
  line,
  recoveryState,
  register,
  registerHooks,
  VERSION,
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
import { wrapGpuInit } from './gpu-init';
import { gaveUp, loseDevice, watch, whenRecoveryChanges } from './recovery';

const loader = /* @__PURE__ */ wrapGpuInit(
  /* @__PURE__ */ createLoader({
    defaultWasmUrl: () => new URL('./gpu.wasm', import.meta.url),
    glue,
  }),
);

// What the shared code needs from this package (internal): the page's device was acquired, and
// what `isSupported()` probes. `init({ gpu })` is `loader.initGpu`, used by `init` below.
registerHooks({ onAcquired: loader.markAcquired, probe: loader.probe, initGpu: loader.initGpu });

/**
 * Loads the engine ahead of the first chart. Optional: charts load it on demand.
 * Pass `{ wasm }` to load the `.wasm` from somewhere other than next to this package, and
 * `{ gpu: { backend } }` to choose WebGPU or WebGL2. Both must come before the first chart:
 * a later `gpu` is ignored with warning W041. Forcing `'webgpu'` rejects when the browser has
 * no WebGPU adapter. `{ warnings: false }` turns the SDK's warnings off.
 */
export const init: (options?: InitOptions) => Promise<void> = loader.init;

// The handle lives as long as its chart (`destroy` frees it, dropping the WebGPU surface). Concurrent calls share the page's one device (WART-26).
const makeHandle: MakeHandle<typeof glue> = async (wasm, canvas) => {
  for (;;) {
    // After a give-up (WART-40) the chart stays blank and never settles; `createChart` itself returned normally.
    if (gaveUp()) return new Promise<never>(() => undefined);
    try {
      const handle = await wasm.gpu_handle_new(canvas);
      watch(wasm);
      canvas.dataset.wasmchartBackend = handle.backend();
      return handle;
    } catch (err) {
      // A chart made during a loss waits for the recovery and tries again.
      if (recoveryState() === 'ok') throw err;
      await whenRecoveryChanges();
    }
  }
};

// A type change makes its handle inside the synchronous `update`, on the device the chart's
// first handle created.
const makeHandleSync = (wasm: typeof glue, canvas: HTMLCanvasElement) => {
  const handle = wasm.gpu_handle_new_sync(canvas);
  canvas.dataset.wasmchartBackend = handle.backend();
  return handle;
};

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
  makeHandleSync,
  // `chart[Symbol.for('wasmchart.test')].loseDevice()` (X7, WART-40); not in the `.d.ts`.
  testHooks: { loseDevice },
});

/**
 * Defines the `<wasm-chart>` element (default tag `wasm-chart`) so a page can draw charts with a
 * tag: set `el.spec` (and `el.data`) as JS properties. Importing `@wasmchart/gpu/element` does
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
