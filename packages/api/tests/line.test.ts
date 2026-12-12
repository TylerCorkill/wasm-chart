// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { line } from '../src/charts/line';
import { createChartFactory } from '../src/create-chart';
import type { WasmHandle } from '../src/define-chart';
import type { ChartSpec } from '../src/generated/spec';
import type { Glue, Loader } from '../src/loader';
import { register } from '../src/registry';

const lineBuild = vi.fn();
const glue = { default: async () => undefined, text_measure_invalidate: () => undefined, line_build: lineBuild } as Glue;
const loader: Loader<Glue> = { init: async () => undefined, load: async () => glue };
const flush = () => new Promise((r) => setTimeout(r, 0));

const handle: WasmHandle = {
  set_size: () => undefined,
  resize: () => undefined,
  set_datasets: () => undefined,
  warnings: () => [],
  render: () => undefined,
  replace_dataset: () => undefined,
  release_dataset: () => undefined,
  apply_spec: () => undefined,
  apply_spec_uncounted: () => undefined,
  to_svg: () => '',
  free: () => undefined,
};

beforeEach(() => lineBuild.mockClear());
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the line chart object', () => {
  test('type, a11yName and marker', () => {
    expect(line.type).toBe('line');
    expect(line.a11yName).toBe('Line chart');
    expect(line.marker).toBe('wasmchart:chart:line');
  });

  test('getBuild returns the wasm export line_build', () => {
    expect(line.getBuild(glue)).toBe(lineBuild);
  });

  test('register(line) then createChart calls line_build with the handle and the spec', async () => {
    register(line);
    const el = document.createElement('div');
    Object.defineProperty(el, 'clientWidth', { configurable: true, value: 600 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 300 });
    document.body.appendChild(el);
    const spec = { type: 'line', x: { field: 'x' }, y: { field: 'y' }, series: [] };

    createChartFactory({ loader, makeHandle: () => handle })(el, spec as unknown as ChartSpec);
    await flush();

    expect(lineBuild).toHaveBeenCalledTimes(1);
    expect(lineBuild).toHaveBeenCalledWith(handle, spec);
  });
});
