import { expect, test, type Page } from '@playwright/test';

// Spec parsing across the wasm boundary (WART-12), through the raw `fixture_parse_spec_*`
// exports of the test glue on the shared fixture page (X15). No chart and no GPU.
const PAGE = 'http://localhost:4174/';

async function openPage(page: Page): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
}

const LINE = {
  type: 'line',
  title: 'p95 latency',
  x: { field: 't', scale: 'time' },
  y: { field: 'ms', label: 'ms', zero: true },
  series: [
    { id: 'api', name: 'API', data: { $data: 0 } },
    { id: 'db', name: 'DB', data: { $data: 1 } },
  ],
  curve: 'monotone',
};

const HISTOGRAM = {
  type: 'histogram',
  data: { $data: 0 },
  bins: { method: 'freedman-diaconis' },
  x: { label: 'Response time (ms)' },
  y: { label: 'Requests', normalize: 'count' },
};

for (const pkg of ['canvas', 'gpu'] as const) {
  test.describe(`@wasmchart/${pkg} spec parsing`, () => {
    async function run(page: Page, fn: 'line' | 'histogram', spec: unknown) {
      return page.evaluate(
        async ({ pkg, fn, spec }) => {
          const glue = await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`);
          await glue.default({ module_or_path: `/packages/conformance/wasm/${pkg}.test.wasm` });
          const lineData = () => {
            const b = new glue.DataSetBuilder('data');
            b.add_time('t', new Float64Array(0));
            b.add_f64('ms', new Float64Array(0));
            return b.finish();
          };
          const valuesData = () => {
            const b = new glue.DataSetBuilder('data');
            b.add_f64('values', new Float64Array(0));
            return b.finish();
          };
          return fn === 'line'
            ? glue.fixture_parse_spec_line(spec, [lineData(), lineData()])
            : glue.fixture_parse_spec_histogram(spec, [valuesData()]);
        },
        { pkg, fn, spec },
      );
    }

    test('the plan examples parse', async ({ page }) => {
      await openPage(page);
      expect(await run(page, 'line', LINE)).toBeUndefined();
      expect(await run(page, 'histogram', HISTOGRAM)).toBeUndefined();
    });

    test('a bad enum value fails with its path and serde message', async ({ page }) => {
      await openPage(page);
      const bad = { ...LINE, x: { field: 't', scale: 'logg' } };
      expect(await run(page, 'line', bad)).toEqual({
        path: 'x.scale',
        message: 'unknown variant `logg`, expected one of `linear`, `log`, `time`',
      });
    });

    test('an unknown top-level key, a bad colour and a bad bins count', async ({ page }) => {
      await openPage(page);
      expect(await run(page, 'line', { ...LINE, titel: 'x' })).toEqual({
        path: 'titel',
        message: 'unknown field "titel"',
      });
      const colour = { ...LINE, series: [{ id: 'a', data: { $data: 0 }, color: 'orange' }] };
      expect(await run(page, 'line', colour)).toEqual({
        path: 'series[0].color',
        message: 'expected a hex colour like "#0072B2"',
      });
      expect(await run(page, 'histogram', { ...HISTOGRAM, bins: { count: 0 } })).toEqual({
        path: 'bins.count',
        message: 'must be at least 1',
      });
      // Integers from JS reach serde as integers.
      expect(await run(page, 'histogram', { ...HISTOGRAM, bins: { count: 12 } })).toBeUndefined();
    });

    test('a missing column is reported by series', async ({ page }) => {
      await openPage(page);
      const bad = { ...LINE, y: { field: 'nope' } };
      expect(await run(page, 'line', bad)).toEqual({
        path: 'series[0].data',
        message: 'missing column "nope"',
      });
    });
  });
}
