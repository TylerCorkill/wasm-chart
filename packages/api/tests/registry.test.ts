// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createChartFactory } from '../src/create-chart';
import { defineChart, type BuildFn, type WasmHandle } from '../src/define-chart';
import { ChartSpecError } from '../src/errors';
import type { ChartSpec } from '../src/generated/spec';
import type { Glue, Loader } from '../src/loader';
import { getChart, register } from '../src/registry';
import { setWarningsEnabled } from '../src/warn';

const glue: Glue = { default: async () => undefined, text_measure_invalidate: () => undefined };
const loader: Loader<Glue> = { init: async () => undefined, load: async () => glue };
const flush = () => new Promise((r) => setTimeout(r, 0));

function sizedDiv(width = 600, height = 300): HTMLDivElement {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: width });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: height });
  document.body.appendChild(el);
  return el;
}

const spec = (s: object) => s as unknown as ChartSpec;

function fakeHandle(calls: string[], warnings: WasmHandle['warnings'] = () => []): WasmHandle {
  return {
    set_size: () => void calls.push('set_size'),
    resize: () => undefined,
    set_datasets: () => void calls.push('set_datasets'),
    warnings: () => {
      calls.push('warnings');
      return warnings();
    },
    render: () => void calls.push('render'),
    replace_dataset: () => undefined,
    release_dataset: () => undefined,
    apply_spec: () => undefined,
    apply_spec_uncounted: () => undefined,
    to_svg: () => '',
    free: () => undefined,
  };
}

let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  setWarningsEnabled(true);
});

afterEach(() => {
  errorSpy.mockRestore();
  warnSpy.mockRestore();
  document.body.innerHTML = '';
});

describe('the registry check in createChart', () => {
  const create = createChartFactory({ loader, makeHandle: () => fakeHandle([]) });

  test('an unregistered type throws a ChartSpecError and appends no canvas', () => {
    const el = sizedDiv();
    let err: unknown;
    try {
      create(el, spec({ type: 'histogram' }));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ChartSpecError);
    const e = err as ChartSpecError;
    expect(e.path).toBe('type');
    expect(e.detail).toBe('chart "histogram" is not registered; import { histogram } and pass it to register()');
    expect(el.querySelectorAll('canvas')).toHaveLength(0);
  });

  test('a missing or non-string type is "missing chart type"', () => {
    for (const bad of [{}, { type: 3 }, { type: null }]) {
      const el = sizedDiv();
      expect(() => create(el, spec(bad))).toThrow(
        expect.objectContaining({ path: 'type', detail: 'missing chart type' }),
      );
      expect(el.querySelectorAll('canvas')).toHaveLength(0);
    }
  });

  test('a non-element is a TypeError, checked before the type', () => {
    expect(() => create({} as HTMLElement, spec({ type: 'nope' }))).toThrow(TypeError);
    expect(() => create(null as unknown as HTMLElement, spec({}))).toThrow(
      'wasmchart: createChart expects an HTMLElement',
    );
  });

  test('registering the same def twice is a no-op; a different def with the same type replaces it', () => {
    const build = vi.fn<BuildFn>();
    const def = defineChart('twice', () => build, { a11yName: 'Twice' });
    register(def, def);
    register(def);
    expect(getChart('twice')).toBe(def);
    const other = defineChart('twice', () => build, { a11yName: 'Other' });
    register(other);
    expect(getChart('twice')).toBe(other);
  });

  test('register() with no arguments does nothing', () => {
    expect(() => register()).not.toThrow();
  });

  test('getBuild gets the wasm namespace; the handle sees set_size, set_datasets, build, warnings, render', async () => {
    const calls: string[] = [];
    const build = vi.fn<BuildFn>(() => void calls.push('build'));
    const getBuild = vi.fn(() => build);
    register(defineChart('ordered', getBuild, { a11yName: 'Ordered' }));
    const handle = fakeHandle(calls);

    createChartFactory({ loader, makeHandle: () => handle })(sizedDiv(), spec({ type: 'ordered', x: 1 }));
    await flush();

    expect(getBuild).toHaveBeenCalledWith(glue);
    expect(build).toHaveBeenCalledWith(handle, { type: 'ordered', x: 1 });
    expect(calls).toEqual(['set_size', 'set_datasets', 'build', 'warnings', 'render']);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  test('a register after createChart does not affect the chart that exists', async () => {
    const first = vi.fn<BuildFn>();
    register(defineChart('late', () => first, { a11yName: 'Late' }));
    createChartFactory({ loader, makeHandle: () => fakeHandle([]) })(sizedDiv(), spec({ type: 'late' }));
    const second = vi.fn<BuildFn>();
    register(defineChart('late', () => second, { a11yName: 'Late 2' }));
    await flush();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  test('a build error { path, message } is logged once as a ChartSpecError; createChart does not throw', async () => {
    register(
      defineChart(
        'broken',
        () => () => {
          throw { path: 'x.scale', message: 'bad' };
        },
        { a11yName: 'Broken' },
      ),
    );
    const calls: string[] = [];
    const el = sizedDiv();

    expect(() =>
      createChartFactory({ loader, makeHandle: () => fakeHandle(calls) })(el, spec({ type: 'broken' })),
    ).not.toThrow();
    await flush();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [label, err] = errorSpy.mock.calls[0]!;
    expect(label).toBe('wasmchart:');
    expect(err).toBeInstanceOf(ChartSpecError);
    expect((err as ChartSpecError).path).toBe('x.scale');
    expect((err as ChartSpecError).detail).toBe('bad');
    expect(calls).not.toContain('render');
    expect(el.querySelectorAll('canvas')).toHaveLength(1);
  });

  test('warnings from the handle print once through warn()', async () => {
    register(defineChart('warns', () => () => undefined, { a11yName: 'Warns' }));
    const handle = fakeHandle([], () => [{ code: 'W000', path: 'warn', message: 'test warning' }]);

    createChartFactory({ loader, makeHandle: () => handle })(sizedDiv(), spec({ type: 'warns' }));
    await flush();

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith('[wasmchart W000] warn: test warning');
  });
});
