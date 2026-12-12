import * as glue from '../wasm/gpu.js';
import {
  createChartFactory,
  createLoader,
  VERSION,
  type Chart,
  type InitOptions,
  type MakeRenderer,
} from '@wasmchart/api';

const loader = /* @__PURE__ */ createLoader({
  defaultWasmUrl: () => new URL('./gpu.wasm', import.meta.url),
  glue,
});

/**
 * Loads the engine ahead of the first chart. Optional: charts load it on demand.
 * Pass `{ wasm }` to load the `.wasm` from somewhere other than next to this package;
 * that must happen before the first chart or `init()` call.
 */
export const init: (options?: InitOptions) => Promise<void> = loader.init;

// Draws nothing yet: WART-9 wires this to the wgpu clear (A4).
const makeRenderer: MakeRenderer<typeof glue> = () => {};

/**
 * Creates a chart in `el`: appends a canvas sized to `el` and draws once the engine is
 * loaded. Returns at once; load and draw errors are reported with `console.error`.
 */
export const createChart: (el: HTMLElement, spec: object) => Chart = /* @__PURE__ */ createChartFactory({
  loader,
  makeRenderer,
});

export { VERSION, type Chart, type InitOptions };
