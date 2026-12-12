// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createChartFactory } from '../src/create-chart';
import type { Glue, Loader } from '../src/loader';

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

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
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
    const hook = vi.fn();
    const createChart = createChartFactory({ loader: fakeLoader(() => d.promise), makeRenderer: hook });
    const el = sizedDiv(600, 300);

    const chart = createChart(el, {});

    expect(chart).toBeTypeOf('object');
    expect(el.querySelectorAll('canvas')).toHaveLength(1);
    expect(hook).not.toHaveBeenCalled();
    d.resolve(fakeGlue);
    await flush();
    expect(hook).toHaveBeenCalledTimes(1);
  });

  test('throws TypeError for a non-element', () => {
    const createChart = createChartFactory({ loader: fakeLoader(async () => fakeGlue), makeRenderer: vi.fn() });
    expect(() => createChart({} as HTMLElement, {})).toThrow(TypeError);
    expect(() => createChart(null as unknown as HTMLElement, {})).toThrow('wasmchart: createChart expects an HTMLElement');
  });

  test('canvas style and backing size from client size × devicePixelRatio', () => {
    vi.stubGlobal('devicePixelRatio', 1.5);
    const createChart = createChartFactory({ loader: fakeLoader(async () => fakeGlue), makeRenderer: vi.fn() });
    const el = sizedDiv(301, 201);

    createChart(el, {});

    const canvas = el.querySelector('canvas')!;
    expect(canvas.style.display).toBe('block');
    expect(canvas.style.width).toBe('100%');
    expect(canvas.style.height).toBe('100%');
    expect(canvas.width).toBe(Math.round(301 * 1.5));
    expect(canvas.height).toBe(Math.round(201 * 1.5));
  });

  test('non-zero size: the hook is called once after load() resolves, with the glue and the canvas', async () => {
    const loader = fakeLoader(async () => fakeGlue);
    const hook = vi.fn();
    const createChart = createChartFactory({ loader, makeRenderer: hook });
    const el = sizedDiv(600, 300);

    createChart(el, {});
    await flush();

    expect(loader.load).toHaveBeenCalledTimes(1);
    expect(hook).toHaveBeenCalledTimes(1);
    expect(hook).toHaveBeenCalledWith(fakeGlue, el.querySelector('canvas'));
  });

  test('0×0 container: load() is called once, no hook call, nothing thrown', async () => {
    const loader = fakeLoader(async () => fakeGlue);
    const hook = vi.fn();
    const createChart = createChartFactory({ loader, makeRenderer: hook });
    const el = sizedDiv(0, 0);

    expect(() => createChart(el, {})).not.toThrow();
    await flush();

    const canvas = el.querySelector('canvas')!;
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(loader.load).toHaveBeenCalledTimes(1);
    expect(hook).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  test('a rejecting loader is reported with console.error; the chart and canvas still exist', async () => {
    const err = new Error('boom');
    const createChart = createChartFactory({ loader: fakeLoader(() => Promise.reject(err)), makeRenderer: vi.fn() });
    const el = sizedDiv(600, 300);

    let chart: unknown;
    expect(() => {
      chart = createChart(el, {});
    }).not.toThrow();
    await flush();

    expect(chart).toBeTypeOf('object');
    expect(el.querySelectorAll('canvas')).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalledWith('wasmchart:', err);
  });

  test('a rejecting hook is reported with console.error', async () => {
    const err = new Error('render failed');
    const createChart = createChartFactory({
      loader: fakeLoader(async () => fakeGlue),
      makeRenderer: async () => {
        throw err;
      },
    });

    expect(() => createChart(sizedDiv(600, 300), {})).not.toThrow();
    await flush();

    expect(errorSpy).toHaveBeenCalledWith('wasmchart:', err);
  });

  test('two calls on the same element give two canvases, keeping existing children', () => {
    const createChart = createChartFactory({ loader: fakeLoader(async () => fakeGlue), makeRenderer: vi.fn() });
    const el = sizedDiv(600, 300);
    el.appendChild(document.createElement('span'));

    createChart(el, {});
    createChart(el, {});

    expect(el.querySelectorAll('canvas')).toHaveLength(2);
    expect(el.querySelectorAll('span')).toHaveLength(1);
  });
});
