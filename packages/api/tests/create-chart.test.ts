// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createChartFactory } from '../src/create-chart';
import { defineChart, type BuildFn, type WasmHandle } from '../src/define-chart';
import type { ChartSpec } from '../src/generated/spec';
import type { Glue, Loader } from '../src/loader';
import { register } from '../src/registry';

type Fake = Glue & { tag: 'fake' };
const fakeGlue: Fake = { tag: 'fake', default: async () => undefined, text_measure_invalidate: () => undefined };

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function fakeLoader(load: () => Promise<Fake>): Loader<Fake> & { load: ReturnType<typeof vi.fn> } {
  return { init: async () => undefined, load: vi.fn(load) };
}

function sizedDiv(width: number, height: number): HTMLDivElement {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: width });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: height });
  document.body.appendChild(el);
  return el;
}

/** Lets queued promise callbacks run. */
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A handle that records its calls in order. */
function fakeHandle(calls: string[] = []): WasmHandle {
  return {
    set_size: vi.fn(() => void calls.push('set_size')),
    set_datasets: vi.fn(() => void calls.push('set_datasets')),
    warnings: vi.fn(() => {
      calls.push('warnings');
      return [];
    }),
    render: vi.fn(() => void calls.push('render')),
    replace_dataset: () => undefined,
    release_dataset: () => undefined,
    apply_spec: () => undefined,
    apply_spec_uncounted: () => undefined,
    to_svg: () => '',
    free: vi.fn(),
  };
}

// The chart every test here creates; its build is replaced per test where it matters.
const build = vi.fn<BuildFn>();
register(defineChart('fake', () => build, { a11yName: 'Fake chart' }));
const SPEC = { type: 'fake' } as unknown as ChartSpec;

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  build.mockReset();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  errorSpy.mockRestore();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('createChart', () => {
  test('returns synchronously and appends one canvas, before a deferred load resolves', async () => {
    const d = deferred<Fake>();
    const makeHandle = vi.fn(() => fakeHandle());
    const createChart = createChartFactory({ loader: fakeLoader(() => d.promise), makeHandle });
    const el = sizedDiv(600, 300);

    const chart = createChart(el, SPEC);

    expect(chart).toBeTypeOf('object');
    expect(el.querySelectorAll('canvas')).toHaveLength(1);
    expect(makeHandle).not.toHaveBeenCalled();
    d.resolve(fakeGlue);
    await flush();
    expect(makeHandle).toHaveBeenCalledTimes(1);
  });

  test('canvas style and backing size from client size × devicePixelRatio', () => {
    vi.stubGlobal('devicePixelRatio', 1.5);
    const createChart = createChartFactory({ loader: fakeLoader(async () => fakeGlue), makeHandle: () => fakeHandle() });
    const el = sizedDiv(301, 201);

    createChart(el, SPEC);

    const canvas = el.querySelector('canvas')!;
    expect(canvas.style.display).toBe('block');
    expect(canvas.style.width).toBe('100%');
    expect(canvas.style.height).toBe('100%');
    expect(canvas.width).toBe(Math.round(301 * 1.5));
    expect(canvas.height).toBe(Math.round(201 * 1.5));
  });

  test('non-zero size: the hook gets the glue and the canvas, then size, datasets, build, warnings, render', async () => {
    const calls: string[] = [];
    const handle = fakeHandle(calls);
    build.mockImplementation(() => void calls.push('build'));
    const makeHandle = vi.fn(() => handle);
    const loader = fakeLoader(async () => fakeGlue);
    vi.stubGlobal('devicePixelRatio', 2);
    const createChart = createChartFactory({ loader, makeHandle });
    const el = sizedDiv(600, 300);

    createChart(el, SPEC);
    await flush();

    expect(loader.load).toHaveBeenCalledTimes(1);
    expect(makeHandle).toHaveBeenCalledWith(fakeGlue, el.querySelector('canvas'));
    expect(handle.set_size).toHaveBeenCalledWith(600, 300, 2);
    expect(calls).toEqual(['set_size', 'set_datasets', 'build', 'warnings', 'render']);
    expect(build).toHaveBeenCalledWith(handle, { type: 'fake' });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  test('0×0 container: the engine loads and the size is set, but nothing is built or rendered', async () => {
    const handle = fakeHandle();
    const loader = fakeLoader(async () => fakeGlue);
    const createChart = createChartFactory({ loader, makeHandle: () => handle });
    const el = sizedDiv(0, 0);

    expect(() => createChart(el, SPEC)).not.toThrow();
    await flush();

    const canvas = el.querySelector('canvas')!;
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(loader.load).toHaveBeenCalledTimes(1);
    expect(handle.set_size).toHaveBeenCalledWith(0, 0, expect.any(Number));
    expect(build).not.toHaveBeenCalled();
    expect(handle.render).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  test('a rejecting loader is reported with console.error; the chart and canvas still exist', async () => {
    const err = new Error('boom');
    const createChart = createChartFactory({
      loader: fakeLoader(() => Promise.reject(err)),
      makeHandle: () => fakeHandle(),
    });
    const el = sizedDiv(600, 300);

    let chart: unknown;
    expect(() => {
      chart = createChart(el, SPEC);
    }).not.toThrow();
    await flush();

    expect(chart).toBeTypeOf('object');
    expect(el.querySelectorAll('canvas')).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalledWith('wasmchart:', err);
  });

  test('a rejecting makeHandle is reported with console.error', async () => {
    const err = new Error('no context');
    const createChart = createChartFactory({
      loader: fakeLoader(async () => fakeGlue),
      makeHandle: async () => {
        throw err;
      },
    });

    expect(() => createChart(sizedDiv(600, 300), SPEC)).not.toThrow();
    await flush();

    expect(errorSpy).toHaveBeenCalledWith('wasmchart:', err);
  });

  test('a render that throws is logged as is', async () => {
    const err = new Error('render failed');
    const handle = fakeHandle();
    handle.render = () => {
      throw err;
    };
    const createChart = createChartFactory({ loader: fakeLoader(async () => fakeGlue), makeHandle: () => handle });

    createChart(sizedDiv(600, 300), SPEC);
    await flush();

    expect(errorSpy).toHaveBeenCalledWith('wasmchart:', err);
  });

  test('two calls on the same element give two canvases, keeping existing children', () => {
    const createChart = createChartFactory({ loader: fakeLoader(async () => fakeGlue), makeHandle: () => fakeHandle() });
    const el = sizedDiv(600, 300);
    el.appendChild(document.createElement('span'));

    createChart(el, SPEC);
    createChart(el, SPEC);

    expect(el.querySelectorAll('canvas')).toHaveLength(2);
    expect(el.querySelectorAll('span')).toHaveLength(1);
  });
});
