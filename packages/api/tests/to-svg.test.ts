// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createChartFactory } from '../src/create-chart';
import { defineChart, type WasmHandle } from '../src/define-chart';
import type { Glue, Loader } from '../src/loader';
import { register } from '../src/registry';
import { hooks, registerHooks } from '../src/hooks';
import { setWarningsEnabled, warnPage } from '../src/warn';

// toSVG, backend and the acquired hook (WART-39) over fake handles.
const NOT_READY = 'wasmchart: chart is not ready';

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
  fake_build: () => undefined,
} as unknown as Glue;

function loaderOf(load: () => Promise<Glue>): Loader<Glue> {
  return { init: async () => undefined, load };
}

function handleOf(over: Partial<WasmHandle> = {}): WasmHandle {
  return {
    set_size: () => undefined,
    resize: () => undefined,
    set_datasets: () => undefined,
    replace_dataset: () => undefined,
    release_dataset: () => undefined,
    apply_spec: () => undefined,
    apply_spec_uncounted: () => undefined,
    warnings: () => [],
    render: () => undefined,
    to_svg: () => '<svg width="1" height="1"/>',
    free: () => undefined,
    ...over,
  };
}

function div(w = 100, h = 100): HTMLDivElement {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: w });
  Object.defineProperty(el, 'clientHeight', { value: h });
  return el;
}

const defaultHooks = { ...hooks };

beforeEach(() => {
  register(defineChart('fake', () => () => undefined, { a11yName: 'Fake' }));
});

afterEach(() => {
  registerHooks(defaultHooks);
  setWarningsEnabled(true);
});

describe('toSVG and backend', () => {
  test('before the engine and handle exist, toSVG throws not-ready and backend is null', async () => {
    let release!: (g: Glue) => void;
    const pending = new Promise<Glue>((r) => (release = r));
    const create = createChartFactory({
      loader: loaderOf(() => pending),
      makeHandle: () => handleOf(),
    });
    const chart = create(div(), { type: 'fake' } as never);
    expect(() => chart.toSVG()).toThrow(NOT_READY);
    expect(chart.backend).toBeNull();
    release(glue);
    await vi.waitFor(() => expect(chart.backend).toBe('canvas2d'));
    expect(chart.toSVG()).toBe('<svg width="1" height="1"/>');
  });

  test('a failed build is not ready', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const create = createChartFactory({
      loader: loaderOf(async () => glue),
      makeHandle: () => handleOf(),
    });
    // `fake_build` throws: the chart's build failed.
    register(
      defineChart(
        'broken',
        () => () => {
          throw { path: 'x', message: 'nope' };
        },
        { a11yName: 'Broken' },
      ),
    );
    const chart = create(div(), { type: 'broken' } as never);
    await vi.waitFor(() => expect(err).toHaveBeenCalled());
    expect(() => chart.toSVG()).toThrow(NOT_READY);
    err.mockRestore();
  });

  test('after destroy, toSVG throws the destroyed error and backend is null', async () => {
    const create = createChartFactory({
      loader: loaderOf(async () => glue),
      makeHandle: () => handleOf(),
    });
    const chart = create(div(), { type: 'fake' } as never);
    await vi.waitFor(() => expect(chart.backend).toBe('canvas2d'));
    chart.destroy();
    expect(() => chart.toSVG()).toThrow('wasmchart: chart has been destroyed');
    expect(chart.backend).toBeNull();
  });

  test('a zero-size chart returns what the engine renders for it', async () => {
    const create = createChartFactory({
      loader: loaderOf(async () => glue),
      makeHandle: () => handleOf({ to_svg: () => '<svg width="0" height="0"/>' }),
    });
    const chart = create(div(0, 0), { type: 'fake' } as never);
    await vi.waitFor(() => expect(chart.backend).toBe('canvas2d'));
    expect(chart.toSVG()).toBe('<svg width="0" height="0"/>');
  });

  test('a gpu handle reports its backend and the acquired hook runs once', async () => {
    const onAcquired = vi.fn();
    registerHooks({ onAcquired });
    const create = createChartFactory({
      loader: loaderOf(async () => glue),
      makeHandle: async () => handleOf({ backend: () => 'webgpu' }),
    });
    const chart = create(div(), { type: 'fake' } as never);
    await vi.waitFor(() => expect(chart.backend).toBe('webgpu'));
    expect(onAcquired).toHaveBeenCalledTimes(1);
  });

  test('no handle (acquisition failed): backend stays null and nothing is acquired', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onAcquired = vi.fn();
    registerHooks({ onAcquired });
    const create = createChartFactory({
      loader: loaderOf(async () => glue),
      makeHandle: async () => {
        throw new Error('no device');
      },
    });
    const chart = create(div(), { type: 'fake' } as never);
    await vi.waitFor(() => expect(err).toHaveBeenCalled());
    expect(chart.backend).toBeNull();
    expect(onAcquired).not.toHaveBeenCalled();
    expect(() => chart.toSVG()).toThrow(NOT_READY);
    err.mockRestore();
  });
});

describe('warnPage', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warnSpy.mockRestore());

  test('prints the X1 line once per page', () => {
    warnPage('W901', 'once');
    warnPage('W901', 'once');
    warnPage('W901', 'other');
    expect(warnSpy.mock.calls).toEqual([['[wasmchart W901] once'], ['[wasmchart W901] other']]);
  });

  test('prints nothing while warnings are off, and does not remember the line', () => {
    setWarningsEnabled(false);
    warnPage('W902', 'later');
    expect(warnSpy).not.toHaveBeenCalled();
    setWarningsEnabled(true);
    warnPage('W902', 'later');
    warnPage('W902', 'later');
    expect(warnSpy.mock.calls).toEqual([['[wasmchart W902] later']]);
  });
});
