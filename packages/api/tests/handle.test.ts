// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createChartFactory } from '../src/create-chart';
import { defineChart, type BuildFn, type WasmHandle } from '../src/define-chart';
import { ChartSpecError } from '../src/errors';
import type { ChartSpec } from '../src/generated/spec';
import type { Chart } from '../src/handle';
import type { Glue, Loader } from '../src/loader';
import { register } from '../src/registry';

const INTERNAL = Symbol.for('wasmchart.internal');
const TEST = Symbol.for('wasmchart.test');

interface Internal {
  replaceSpec(spec: ChartSpec): void;
  disposers: (() => void)[];
  specDomHooks: ((spec: ChartSpec) => void)[];
  canvasHooks: ((a: HTMLCanvasElement, b: HTMLCanvasElement) => void)[];
}
interface TestHook {
  counters(): unknown;
  whenRendered(): Promise<void>;
  svg(): string;
}
const internal = (c: Chart) => (c as unknown as Record<symbol, Internal>)[INTERNAL]!;
const hook = (c: Chart) => (c as unknown as Record<symbol, TestHook>)[TEST]!;

/** A glue with just enough of `DataSetBuilder` for `ingest`. */
class FakeBuilder {
  add_f64(): void {}
  add_time(): void {}
  add_str(): void {}
  finish() {
    return { len: () => 0, names: () => [], free: () => undefined };
  }
  free(): void {}
}
const glue = {
  default: async () => undefined,
  text_measure_invalidate: () => undefined,
  DataSetBuilder: FakeBuilder,
} as unknown as Glue;
const loader: Loader<Glue> = { init: async () => undefined, load: async () => glue };

interface Fake extends WasmHandle {
  log: string[];
  freed: number;
}

function fakeHandle(log: string[] = [], opts: { failApply?: () => unknown } = {}): Fake {
  const h: Fake = {
    log,
    freed: 0,
    set_size: () => void log.push('set_size'),
    resize: () => undefined,
    set_datasets: (sets) => void log.push(`set_datasets:${sets.length}`),
    replace_dataset: (slot) => void log.push(`replace:${slot}`),
    release_dataset: (slot) => void log.push(`release:${slot}`),
    apply_spec: (spec, from) => {
      const err = opts.failApply?.();
      if (err !== undefined) throw err;
      log.push(`apply:${from}:${JSON.stringify(spec)}`);
    },
    apply_spec_uncounted: (spec, from) => {
      const err = opts.failApply?.();
      if (err !== undefined) throw err;
      log.push(`apply-uncounted:${from}:${JSON.stringify(spec)}`);
    },
    warnings: () => [],
    render: () => void log.push('render'),
    to_svg: () => '<svg/>',
    free: () => {
      h.freed++;
    },
  };
  return h;
}

function sizedDiv(w = 640, h = 400): HTMLDivElement {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: w });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: h });
  document.body.appendChild(el);
  return el;
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const build = vi.fn<BuildFn>();
const buildHist = vi.fn<BuildFn>();
register(defineChart('fake', () => build, { a11yName: 'Fake' }));
register(defineChart('fake2', () => buildHist, { a11yName: 'Fake 2' }));

const D1 = { t: [1], y: [1] };
const D2 = { t: [1], y: [2] };
const spec = (extra: object = {}) =>
  ({
    type: 'fake',
    x: { field: 't' },
    y: { field: 'y' },
    series: [
      { id: 'a', data: D1 },
      { id: 'b', data: D2 },
    ],
    ...extra,
  }) as unknown as ChartSpec;

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  build.mockReset();
  buildHist.mockReset();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  errorSpy.mockRestore();
  document.body.innerHTML = '';
});

async function ready(handles: Fake[] = [fakeHandle()], s: ChartSpec = spec()) {
  const made: Fake[] = [];
  const createChart = createChartFactory({
    loader,
    makeHandle: () => {
      const h = handles[made.length] ?? fakeHandle();
      made.push(h);
      return h;
    },
  });
  const el = sizedDiv();
  const chart = createChart(el, s);
  await hook(chart).whenRendered();
  return { chart, el, made, h: made[0]! };
}

describe('update', () => {
  test('a stage change re-enters at that stage with the slotted spec, rendering once per task', async () => {
    const { chart, h } = await ready();
    h.log.length = 0;
    chart.update({ title: 'x' });
    chart.update({ curve: 'step' });
    expect(h.log).toEqual([
      'apply:6:{"type":"fake","x":{"field":"t"},"y":{"field":"y"},"series":[{"id":"a","data":{"$data":0}},{"id":"b","data":{"$data":1}}],"title":"x"}',
      'apply:7:{"type":"fake","x":{"field":"t"},"y":{"field":"y"},"series":[{"id":"a","data":{"$data":0}},{"id":"b","data":{"$data":1}}],"title":"x","curve":"step"}',
    ]);
    await hook(chart).whenRendered();
    expect(h.log.filter((l) => l === 'render')).toHaveLength(1);
  });

  test('a none change applies nothing and draws nothing, but calls the hooks', async () => {
    const { chart, h } = await ready();
    const seen: unknown[] = [];
    internal(chart).specDomHooks.push((s) => seen.push(s));
    h.log.length = 0;
    chart.update({ tooltip: false } as never);
    await hook(chart).whenRendered();
    expect(h.log).toEqual([]);
    expect(seen).toHaveLength(1);
    expect((seen[0] as { tooltip: unknown }).tooltip).toBe(false);
  });

  test('only a new data object is ingested', async () => {
    const { chart, h } = await ready();
    h.log.length = 0;
    const fresh = { t: [1], y: [3] };
    chart.update({ series: [{ id: 'a', data: D1 }, { id: 'b', data: fresh }] } as never);
    expect(h.log[0]).toBe('replace:1');
    expect(h.log[1]).toMatch(/^apply:3:/);
  });

  test('an invalid update throws, keeps the spec and the data, and calls no hook', async () => {
    let fail = false;
    const h = fakeHandle([], { failApply: () => (fail ? { path: 'y.scale', message: 'bad' } : undefined) });
    const { chart } = await ready([h]);
    const hooks = vi.fn();
    internal(chart).specDomHooks.push(hooks);
    fail = true;
    expect(() => chart.update({ y: { scale: 'log' } } as never)).toThrow(ChartSpecError);
    try {
      chart.update({ y: { scale: 'log' } } as never);
    } catch (err) {
      expect((err as ChartSpecError).path).toBe('y.scale');
    }
    expect(hooks).not.toHaveBeenCalled();
    fail = false;
    h.log.length = 0;
    chart.update({ title: 'x' });
    expect(h.log[0]).not.toContain('scale');
  });

  test('before the engine is ready it only stores the spec; the first build uses it', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: Loader<Glue> = { init: async () => undefined, load: async () => (await gate, glue) };
    const h = fakeHandle();
    const chart = createChartFactory({ loader: slow, makeHandle: () => h })(sizedDiv(), spec());
    const hooks = vi.fn();
    internal(chart).specDomHooks.push(hooks);
    chart.update({ title: 'early' });
    chart.setData('a', { t: [1, 2], y: [1, 2] });
    expect(() => chart.setData('nope', { t: [], y: [] })).toThrow(ChartSpecError);
    release();
    await hook(chart).whenRendered();
    expect(build).toHaveBeenCalledOnce();
    const built = build.mock.calls[0]![1] as { title: string; series: { data: { $data: number } }[] };
    expect(built.title).toBe('early');
    expect(h.log).not.toContain('apply');
    expect(hooks).not.toHaveBeenCalled();
  });

  test('a type change builds the new chart on a new canvas first and frees the old handle after', async () => {
    const { chart, el, made, h } = await ready([fakeHandle(), fakeHandle()]);
    const before = el.querySelector('canvas')!;
    const replaced = vi.fn();
    internal(chart).canvasHooks.push(replaced);
    chart.update({ type: 'fake2', data: { values: [1] } } as never);
    expect(made).toHaveLength(2);
    expect(buildHist).toHaveBeenCalledOnce();
    expect(h.freed).toBe(1);
    expect(made[1]!.freed).toBe(0);
    const canvases = el.querySelectorAll('canvas');
    expect(canvases).toHaveLength(1);
    expect(canvases[0]).not.toBe(before);
    expect(replaced).toHaveBeenCalledWith(canvases[0], before);
    expect(made[1]!.log[0]).toBe('set_size');
  });

  test('a failed type change frees the new handle and keeps the old chart', async () => {
    const { chart, el, made, h } = await ready([fakeHandle(), fakeHandle()]);
    const before = el.querySelector('canvas')!;
    buildHist.mockImplementation(() => {
      throw { path: 'data.values', message: 'missing column' };
    });
    expect(() => chart.update({ type: 'fake2', data: { values: [1] } } as never)).toThrow(ChartSpecError);
    expect(h.freed).toBe(0);
    expect(made[1]!.freed).toBe(1);
    expect(el.querySelectorAll('canvas')).toHaveLength(1);
    expect(el.querySelector('canvas')).toBe(before);
  });

  test('an unregistered type throws synchronously', async () => {
    const { chart } = await ready();
    expect(() => chart.update({ type: 'nope' } as never)).toThrow(ChartSpecError);
  });
});

describe('setData', () => {
  test('re-ingests, applies at stage 3 uncounted and renders', async () => {
    const { chart, h } = await ready();
    h.log.length = 0;
    const cols = D2;
    chart.setData('b', cols); // the same object: still ingested
    expect(h.log[0]).toBe('replace:1');
    expect(h.log[1]).toMatch(/^apply-uncounted:3:/);
    await hook(chart).whenRendered();
    expect(h.log).toContain('render');
  });

  test('a series that shares its data object gets a slot of its own', async () => {
    const shared = { t: [1], y: [1] };
    const s = spec({
      series: [
        { id: 'a', data: shared },
        { id: 'b', data: shared },
      ],
    });
    const { chart, h } = await ready([fakeHandle()], s);
    h.log.length = 0;
    chart.setData('b', { t: [1], y: [9] });
    expect(h.log[0]).toBe('replace:1');
    expect(h.log[1]).toContain('"series":[{"id":"a","data":{"$data":0}},{"id":"b","data":{"$data":1}}]');
  });

  test('an unknown id is a ChartSpecError at setData("id")', async () => {
    const { chart, h } = await ready();
    h.log.length = 0;
    try {
      chart.setData('nope', { t: [], y: [] });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ChartSpecError);
      expect((err as ChartSpecError).path).toBe('setData("nope")');
      expect((err as ChartSpecError).detail).toBe('unknown series id');
    }
    expect(h.log).toEqual([]);
  });
});

describe('destroy', () => {
  test('runs the disposers last first; one that throws does not stop the rest or destroy', async () => {
    const { chart, el, h } = await ready();
    const order: string[] = [];
    internal(chart).disposers.push(
      () => order.push('first'),
      () => {
        throw new Error('boom');
      },
      () => order.push('last'),
    );
    expect(() => chart.destroy()).not.toThrow();
    expect(order).toEqual(['last', 'first']);
    expect(errorSpy).toHaveBeenCalledWith('wasmchart:', expect.objectContaining({ message: 'boom' }));
    expect(h.freed).toBe(1);
    expect(el.querySelectorAll('canvas')).toHaveLength(0);
    expect(document.body.contains(el)).toBe(true);
  });

  test('is idempotent and later calls throw the destroyed error', async () => {
    const { chart, h } = await ready();
    chart.destroy();
    expect(() => chart.destroy()).not.toThrow();
    expect(h.freed).toBe(1);
    const message = 'wasmchart: chart has been destroyed';
    expect(() => chart.update({ title: 'x' })).toThrow(message);
    expect(() => chart.setData('a', { t: [], y: [] })).toThrow(message);
    expect(() => internal(chart).replaceSpec(spec())).toThrow(message);
    await expect(hook(chart).whenRendered()).resolves.toBeUndefined();
    expect(() => hook(chart).counters()).toThrow('wasmchart: test hooks need the test wasm build');
  });

  test('cancels a pending frame', async () => {
    const { chart, h } = await ready();
    h.log.length = 0;
    chart.update({ title: 'x' });
    chart.destroy();
    await flush();
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    expect(h.log).not.toContain('render');
  });

  test('while the engine is still loading, the handle is freed and nothing is built', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: Loader<Glue> = { init: async () => undefined, load: async () => (await gate, glue) };
    const h = fakeHandle();
    const makeHandle = vi.fn(() => h);
    const chart = createChartFactory({ loader: slow, makeHandle })(sizedDiv(), spec());
    chart.destroy();
    release();
    await flush();
    expect(build).not.toHaveBeenCalled();
    expect(h.freed + (makeHandle.mock.calls.length === 0 ? 1 : 0)).toBe(1);
  });
});

describe('replaceSpec and the hooks', () => {
  test('replaceSpec takes the whole spec: a removed key goes back to its default', async () => {
    const { chart, h } = await ready([fakeHandle()], spec({ curve: 'step' }));
    h.log.length = 0;
    const next = spec();
    internal(chart).replaceSpec(next);
    expect(h.log[0]).toMatch(/^apply:7:/);
    expect(h.log[0]).not.toContain('curve');
  });

  test('a structurally equal replaceSpec changes nothing', async () => {
    const s = spec();
    const { chart, h } = await ready([fakeHandle()], s);
    h.log.length = 0;
    internal(chart).replaceSpec(spec());
    // spec() builds the same data objects D1/D2, so nothing changed.
    expect(h.log).toEqual([]);
  });

  test('a hook that throws is logged and the others still run', async () => {
    const { chart } = await ready();
    const second = vi.fn();
    internal(chart).specDomHooks.push(() => {
      throw new Error('hook');
    }, second);
    chart.update({ title: 'x' });
    expect(second).toHaveBeenCalledOnce();
    expect(errorSpy).toHaveBeenCalledWith('wasmchart:', expect.objectContaining({ message: 'hook' }));
  });

  test('the symbol hooks are not enumerable', async () => {
    const { chart } = await ready();
    expect(Object.getOwnPropertySymbols(chart).length).toBe(2);
    expect(Object.keys(chart).sort()).toEqual(['backend', 'destroy', 'on', 'resize', 'setData', 'toSVG', 'update']);
    for (const sym of Object.getOwnPropertySymbols(chart)) {
      expect(Object.getOwnPropertyDescriptor(chart, sym)!.enumerable).toBe(false);
    }
  });

  test('svg() works in every build; counters() throws without the test wasm', async () => {
    const { chart } = await ready();
    expect(hook(chart).svg()).toBe('<svg/>');
    expect(() => hook(chart).counters()).toThrow('wasmchart: test hooks need the test wasm build');
  });
});
