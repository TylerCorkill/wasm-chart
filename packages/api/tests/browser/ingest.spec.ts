import { expect, test, type Page } from '@playwright/test';

// Runs on the shared fixture page (X15): raw exports from the test glue, and the real
// `ingest` from source. No chart and no GPU, so the gpu package passes in every project.
const PAGE = 'http://localhost:4174/';

async function openPage(page: Page): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
}

for (const pkg of ['canvas', 'gpu'] as const) {
  test.describe(`@wasmchart/${pkg} test glue`, () => {
    test('a 1,000,000-row builder rejects a 999,999-row column with its path', async ({ page }) => {
      await openPage(page);
      const result = await page.evaluate(async (pkg) => {
        const glue = await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`);
        await glue.default({ module_or_path: `/packages/conformance/wasm/${pkg}.test.wasm` });
        const t = new Float64Array(1_000_000);
        const ms = new Float64Array(999_999);
        for (let i = 0; i < t.length; i++) t[i] = i;
        const b = new glue.DataSetBuilder('series[1].data');
        b.add_time('t', t);
        b.add_f64('ms', ms);
        try {
          b.finish();
          return { ok: true };
        } catch (err) {
          return { ok: false, err: { path: (err as { path: string }).path, message: (err as { message: string }).message } };
        }
      }, pkg);
      expect(result).toEqual({
        ok: false,
        err: { path: 'series[1].data.ms', message: 'length 999999, expected 1000000' },
      });
    });

    test('ingest of columns returns a handle with the right len() and names()', async ({ page }) => {
      await openPage(page);
      const out = await page.evaluate(async (pkg) => {
        const glue = await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`);
        await glue.default({ module_or_path: `/packages/conformance/wasm/${pkg}.test.wasm` });
        const { toColumns } = await import(/* @vite-ignore */ '/packages/api/src/data/columns.ts');
        const { ingest } = await import(/* @vite-ignore */ '/packages/api/src/data/ingest.ts');
        const cols = toColumns(
          { t: [new Date(0), new Date(1000)], y: new Float64Array([1, 2]), label: ['a', null] },
          'data',
        );
        const h = ingest(glue, cols, 'data');
        const res = { len: h.len(), names: h.names() };
        h.free();
        return res;
      }, pkg);
      expect(out).toEqual({ len: 2, names: ['t', 'y', 'label'] });
    });

    test('ingest of row objects returns a handle with the right len() and names()', async ({ page }) => {
      await openPage(page);
      const out = await page.evaluate(async (pkg) => {
        const glue = await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`);
        await glue.default({ module_or_path: `/packages/conformance/wasm/${pkg}.test.wasm` });
        const { toColumns } = await import(/* @vite-ignore */ '/packages/api/src/data/columns.ts');
        const { ingest } = await import(/* @vite-ignore */ '/packages/api/src/data/ingest.ts');
        const rows = [{ x: 1, name: 'a' }, { x: 2 }, { name: 'c', x: 3 }];
        const h = ingest(glue, toColumns(rows, 'data'), 'data');
        const res = { len: h.len(), names: h.names() };
        h.free();
        const empty = ingest(glue, toColumns([], 'data'), 'data');
        const emptyRes = { len: empty.len(), names: empty.names() };
        empty.free();
        return { res, emptyRes };
      }, pkg);
      expect(out.res).toEqual({ len: 3, names: ['x', 'name'] });
      expect(out.emptyRes).toEqual({ len: 0, names: [] });
    });

    test('ingest of columns of different lengths throws ChartSpecError', async ({ page }) => {
      await openPage(page);
      const out = await page.evaluate(async (pkg) => {
        const glue = await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`);
        await glue.default({ module_or_path: `/packages/conformance/wasm/${pkg}.test.wasm` });
        const { toColumns } = await import(/* @vite-ignore */ '/packages/api/src/data/columns.ts');
        const { ingest } = await import(/* @vite-ignore */ '/packages/api/src/data/ingest.ts');
        const { ChartSpecError } = await import(/* @vite-ignore */ '/packages/api/src/errors.ts');
        try {
          ingest(glue, toColumns({ t: new Float64Array(100), ms: new Float64Array(99) }, 'series[1].data'), 'series[1].data');
        } catch (err) {
          return {
            isSpecError: err instanceof ChartSpecError,
            name: (err as Error).name,
            message: (err as Error).message,
            path: (err as { path: string }).path,
          };
        }
        return null;
      }, pkg);
      expect(out).toEqual({
        isSpecError: true,
        name: 'ChartSpecError',
        message: 'series[1].data.ms: length 99, expected 100',
        path: 'series[1].data.ms',
      });
    });
  });
}
