import { extractData } from './data/columns';
import { ingest, type DataSetHandle, type GlueExports } from './data/ingest';
import type { WasmHandle } from './define-chart';
import { ChartSpecError } from './errors';
import type { ChartSpec } from './generated/spec';
import type { Glue, Loader } from './loader';
import { getChart } from './registry';
import { warn } from './warn';

/** A chart created by `createChart`. Members arrive in WART-36 and WART-39. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Chart {}

/**
 * Per-package hook: makes the chart's wasm handle once the engine is loaded. The canvas package
 * returns `new wasm.Handle(canvas)`, the gpu package awaits `wasm.gpu_handle_new(canvas)`.
 */
export type MakeHandle<E> = (wasm: E, canvas: HTMLCanvasElement) => WasmHandle | Promise<WasmHandle>;

const NOT_AN_ELEMENT = 'wasmchart: createChart expects an HTMLElement';

/** Handles live as long as their canvas (WART-36 adds destroy). Dropping one would drop its GPU surface. */
const handles = new WeakMap<HTMLCanvasElement, WasmHandle>();

function report(err: unknown): void {
  console.error('wasmchart:', err);
}

/** A build error from Rust is a plain `{ path, message }` object. */
function isBuildError(err: unknown): err is { path: string; message: string } {
  return (
    typeof err === 'object' &&
    err !== null &&
    typeof (err as { path?: unknown }).path === 'string' &&
    typeof (err as { message?: unknown }).message === 'string'
  );
}

/**
 * Builds a package's `createChart` (X3). In order: the element is checked, the chart type is
 * looked up in the registry (both synchronously, before any canvas exists), the canvas is
 * created and returned; then, once the engine is loaded: handle, size, data, the chart's build
 * export, warnings, first render. Errors after the synchronous part go to `console.error`.
 */
export function createChartFactory<E extends Glue>(cfg: {
  loader: Loader<E>;
  makeHandle: MakeHandle<E>;
}): (el: HTMLElement, spec: ChartSpec) => Chart {
  return function createChart(el: HTMLElement, spec: ChartSpec): Chart {
    if (!(typeof HTMLElement !== 'undefined' && el instanceof HTMLElement)) {
      throw new TypeError(NOT_AN_ELEMENT);
    }
    const type = (spec as { type?: unknown } | null | undefined)?.type;
    if (typeof type !== 'string') throw new ChartSpecError('type', 'missing chart type');
    const def = getChart(type);
    if (def === undefined) {
      throw new ChartSpecError(
        'type',
        `chart "${type}" is not registered; import { ${type} } and pass it to register()`,
      );
    }

    const canvas = el.ownerDocument.createElement('canvas');
    canvas.style.cssText = 'display:block; width:100%; height:100%';
    const dpr = globalThis.devicePixelRatio || 1;
    const cssW = el.clientWidth;
    const cssH = el.clientHeight;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    el.appendChild(canvas);

    const chart: Chart = {};
    const run = async (): Promise<void> => {
      const wasm = await cfg.loader.load();
      const h = await cfg.makeHandle(wasm, canvas);
      handles.set(canvas, h);
      h.set_size(cssW, cssH, dpr);
      // A 0-sized chart stays blank: the engine is loaded, nothing is built or drawn (resize: WART-37).
      if (canvas.width === 0 || canvas.height === 0) return;

      const { spec: s, data, paths } = extractData(spec);
      const sets: DataSetHandle[] = [];
      try {
        data.forEach((cols, i) => sets.push(ingest(wasm as unknown as GlueExports, cols, paths[i]!)));
      } catch (err) {
        for (const set of sets) set.free();
        throw err;
      }
      h.set_datasets(sets);
      try {
        def.getBuild(wasm)(h, s);
      } catch (err) {
        throw isBuildError(err) ? new ChartSpecError(err.path, err.message) : err;
      }
      for (const entry of h.warnings()) warn(chart, entry);
      h.render();
    };
    run().catch(report);
    return chart;
  };
}
