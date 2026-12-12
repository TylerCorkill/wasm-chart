import type { Glue, Loader } from './loader';

/** A chart created by `createChart`. Members arrive in WART-36 and WART-39. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Chart {}

/** Per-package hook: draws the chart once the engine is loaded. */
export type MakeRenderer<E> = (wasm: E, canvas: HTMLCanvasElement) => void | Promise<void>;

const NOT_AN_ELEMENT = 'wasmchart: createChart expects an HTMLElement';

function report(err: unknown): void {
  console.error('wasmchart:', err);
}

/**
 * Builds a package's `createChart`. The chart's canvas is created at once; the engine is
 * loaded through the shared loader (D9) and the hook draws when it is ready.
 */
export function createChartFactory<E extends Glue>(cfg: {
  loader: Loader<E>;
  makeRenderer: MakeRenderer<E>;
}): (el: HTMLElement, spec: object) => Chart {
  return function createChart(el: HTMLElement, _spec: object): Chart {
    if (!(typeof HTMLElement !== 'undefined' && el instanceof HTMLElement)) {
      throw new TypeError(NOT_AN_ELEMENT);
    }
    const canvas = el.ownerDocument.createElement('canvas');
    canvas.style.cssText = 'display:block; width:100%; height:100%';
    const dpr = globalThis.devicePixelRatio || 1;
    canvas.width = Math.round(el.clientWidth * dpr);
    canvas.height = Math.round(el.clientHeight * dpr);
    el.appendChild(canvas);

    // A 0-sized chart stays blank: still load the engine, but draw nothing (resize: WART-37).
    const empty = canvas.width === 0 || canvas.height === 0;
    cfg.loader
      .load()
      .then((wasm) => (empty ? undefined : cfg.makeRenderer(wasm, canvas)))
      .catch(report);

    return {};
  };
}
