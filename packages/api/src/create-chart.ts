import { labelCanvas } from './a11y';
import type { WasmHandle } from './define-chart';
import type { ChartSpec } from './generated/spec';
import { ChartHandle, chartDefOf, makeCanvas, type Chart, type HandleConfig } from './handle';
import type { Glue, Loader } from './loader';

export type { Chart } from './handle';

/**
 * Per-package hook: makes the chart's wasm handle once the engine is loaded. The canvas package
 * returns `new wasm.Handle(canvas)`, the gpu package awaits `wasm.gpu_handle_new(canvas)`.
 */
export type MakeHandle<E> = (wasm: E, canvas: HTMLCanvasElement) => WasmHandle | Promise<WasmHandle>;

const NOT_AN_ELEMENT = 'wasmchart: createChart expects an HTMLElement';

/**
 * Builds a package's `createChart` (X3). In order: the element is checked, the chart type is
 * looked up in the registry (both synchronously, before any canvas exists), the canvas is
 * created and returned; then, once the engine is loaded: handle, size, data, the chart's build
 * export, warnings, first render. Errors after the synchronous part go to `console.error`.
 * `makeHandleSync` makes a handle without waiting; a type change needs it when `makeHandle`
 * is asynchronous (the gpu package).
 */
export function createChartFactory<E extends Glue>(cfg: {
  loader: Loader<E>;
  makeHandle: MakeHandle<E>;
  makeHandleSync?: (wasm: E, canvas: HTMLCanvasElement) => WasmHandle;
  /** Extra functions on every chart's test hook (X7). */
  testHooks?: Record<string, () => void>;
}): (el: HTMLElement, spec: ChartSpec) => Chart {
  return function createChart(el: HTMLElement, spec: ChartSpec): Chart {
    if (!(typeof HTMLElement !== 'undefined' && el instanceof HTMLElement)) {
      throw new TypeError(NOT_AN_ELEMENT);
    }
    const def = chartDefOf(spec);

    const dpr = globalThis.devicePixelRatio || 1;
    const cssW = el.clientWidth;
    const cssH = el.clientHeight;
    const canvas = makeCanvas(el.ownerDocument, cssW, cssH, dpr);
    labelCanvas(canvas, spec);
    el.appendChild(canvas);

    const handle = new ChartHandle(cfg as unknown as HandleConfig, spec, def, canvas, {
      cssW,
      cssH,
      dpr,
    });
    // Keep the accessible name current: after every successful update/setData, and on the new
    // canvas after a type change (WART-41).
    let current = canvas;
    handle.canvasHooks.push((created) => {
      current = created;
    });
    handle.specDomHooks.push((next) => labelCanvas(current, next));
    handle.start();
    return handle.chart;
  };
}
