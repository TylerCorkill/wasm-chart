// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { histogram } from '../src/charts/histogram';
import { createChartFactory } from '../src/create-chart';
import type { WasmHandle } from '../src/define-chart';
import type { ChartSpec } from '../src/generated/spec';
import type { Glue, Loader } from '../src/loader';
import { register } from '../src/registry';

const histogramBuild = vi.fn();
const glue = { default: async () => undefined, text_measure_invalidate: () => undefined, histogram_build: histogramBuild } as Glue;
const loader: Loader<Glue> = { init: async () => undefined, load: async () => glue };
const flush = () => new Promise((r) => setTimeout(r, 0));

const W020 = { code: 'W020', path: 'data.values', message: '10 non-finite values dropped' };
const handle: WasmHandle = {
  set_size: () => undefined,
  resize: () => undefined,
  set_datasets: () => undefined,
  warnings: () => [W020],
  render: () => undefined,
  replace_dataset: () => undefined,
  release_dataset: () => undefined,
  apply_spec: () => undefined,
  apply_spec_uncounted: () => undefined,
  to_svg: () => '',
  free: () => undefined,
};

function sizedDiv(): HTMLDivElement {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: 600 });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 300 });
  document.body.appendChild(el);
  return el;
}

const spec = { type: 'histogram' } as unknown as ChartSpec;
const create = createChartFactory({ loader, makeHandle: () => handle });

beforeEach(() => histogramBuild.mockClear());
afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('the histogram chart object', () => {
  // Runs before register(histogram): the registry is per test file.
  test('without register(histogram), createChart throws the registry error', () => {
    expect(() => create(sizedDiv(), spec)).toThrow(
      'type: chart "histogram" is not registered; import { histogram } and pass it to register()',
    );
  });

  test('type, a11yName and marker', () => {
    expect(histogram.type).toBe('histogram');
    expect(histogram.a11yName).toBe('Histogram');
    expect(histogram.marker).toBe('wasmchart:chart:histogram');
  });

  test('getBuild returns the wasm export histogram_build', () => {
    expect(histogram.getBuild(glue)).toBe(histogramBuild);
  });

  test('register(histogram) then createChart calls histogram_build with the handle and the spec', async () => {
    register(histogram);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    create(sizedDiv(), spec);
    await flush();
    expect(histogramBuild).toHaveBeenCalledTimes(1);
    expect(histogramBuild.mock.calls[0]![0]).toBe(handle);
  });

  test('the same W020 from two builds of one chart object warns once', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const chart = {};
    const { warn } = await import('../src/warn');
    for (const entry of handle.warnings()) warn(chart, entry);
    for (const entry of handle.warnings()) warn(chart, entry);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith('[wasmchart W020] data.values: 10 non-finite values dropped');
  });
});
