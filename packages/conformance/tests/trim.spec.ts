import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { trimWasm } from '../../trim/src/index';
import { loadCases, repoRoot, sceneJson, snapshotPath, toleranceOf } from './load-cases';

// The trimmed wasm (WART-43): the test canvas wasm (X15) with every chart but `line` removed, loaded by
// the public API on the fixture page with its own test glue (X7). Run `pnpm build:wasm:test` first.
// FIXTURE_PAGE points the spec at another fixture server.
//
//  - The `line-linear` conformance case (WART-30's committed snapshot) is drawn by the trimmed wasm and
//    compared with the snapshot the way conformance.spec.ts does (WART-27).
//  - `createChart` with only `line` registered draws the same pixels as with the untrimmed wasm. (The
//    chart's layout uses the browser's real font metrics, the snapshot's uses FixedMetrics, so a
//    `createChart` canvas is not comparable with the snapshot on every machine.)
//  - With `histogram` registered too, `createChart` fails at build, logs the error and draws nothing.
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const ROOT = repoRoot();
const WASM_DIR = join(ROOT, 'packages/conformance/wasm');
const TRIMMED = join(WASM_DIR, 'trimmed', 'canvas.test.wasm');
const TRIMMED_URL = '/packages/conformance/wasm/trimmed/canvas.test.wasm';
const FULL_URL = '/packages/conformance/wasm/canvas.test.wasm';
const SIZE = { w: 640, h: 400 }; // the size of the line-3x20 fixture (X11)

test.describe('trimmed canvas.test.wasm', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-webgl2', 'canvas only, one lane (WART-43)');
  });

  test.beforeAll(async () => {
    const wasm = new Uint8Array(readFileSync(join(WASM_DIR, 'canvas.test.wasm')));
    const trimmed = await trimWasm({ wasm, keepCharts: ['line'] });
    expect(trimmed.removed).toContain('histogram_build');
    mkdirSync(join(WASM_DIR, 'trimmed'), { recursive: true });
    writeFileSync(TRIMMED, trimmed.wasm);
  });

  function consoleErrors(page: Page): string[] {
    const errors: string[] = [];
    page.on('console', (m: ConsoleMessage) => {
      // The browser's own favicon request is not the chart's.
      if (m.type() === 'error' && !m.location().url.endsWith('/favicon.ico')) errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(e.message));
    return errors;
  }

  /** Opens the fixture page, loads `wasm` through the public API, registers charts and sizes `#chart`. */
  async function open(page: Page, wasm: string, register: ('line' | 'histogram')[]): Promise<void> {
    await page.goto(PAGE);
    await page.waitForFunction(() => 'fixturePage' in window);
    await page.evaluate(
      async ({ url, register, size }) => {
        const pkg = await window.fixturePage.loadPackage('canvas');
        await (pkg.init as (o: object) => Promise<void>)({ wasm: url });
        const el = document.getElementById('chart')!;
        el.style.width = `${size.w}px`;
        el.style.height = `${size.h}px`;
        for (const name of register) pkg.register(pkg[name]);
      },
      { url: wasm, register, size: SIZE },
    );
  }

  /** `createChart` of the line-3x20 fixture on the opened page; the canvas as a PNG data URL once drawn. */
  async function drawLine(page: Page): Promise<string> {
    await page.evaluate(async () => {
      const { createChart } = await window.fixturePage.loadPackage('canvas');
      const { Gen, walk } = (await import(/* @vite-ignore */ '/tests/fixtures/gen.ts')) as typeof import('../../../tests/fixtures/gen');
      const gen = new Gen(42);
      const series = ['a', 'b', 'c'].map((id) => ({
        id,
        data: { x: Float64Array.from({ length: 20 }, (_, i) => i), y: walk(gen, 20) },
      }));
      createChart(document.getElementById('chart')!, { type: 'line', x: { field: 'x' }, y: { field: 'y' }, series } as never);
    });
    // Until the chart has drawn, the canvas holds no pixel; the test timeout ends a stuck run (X5).
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const c = document.querySelector('#chart canvas') as HTMLCanvasElement;
            return c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.some((v) => v !== 0);
          }),
        { timeout: 0, message: 'the line chart never drew' },
      )
      .toBe(true);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return page.evaluate(() => (document.querySelector('#chart canvas') as HTMLCanvasElement).toDataURL());
  }

  test('draws the line-linear conformance case like its committed snapshot', async ({ page }) => {
    const c = loadCases().find((x) => x.name === 'line-linear')!;
    expect([c.width, c.height]).toEqual([SIZE.w, SIZE.h]);
    const errors = consoleErrors(page);
    await page.goto(PAGE);
    await page.waitForFunction(() => 'fixturePage' in window);
    // The raw test glue next to its trimmed wasm, as conformance.spec.ts loads the full one.
    await page.evaluate(
      async ({ json, svgUrl, w, h, wasm }) => {
        const glue = (await import(/* @vite-ignore */ '/packages/conformance/wasm/canvas.test.js')) as {
          default: (init: { module_or_path: string }) => Promise<unknown>;
          fixture_render_scene: (canvas: HTMLCanvasElement, json: string, w: number, h: number, dpr: number) => Promise<void>;
        };
        await glue.default({ module_or_path: wasm });
        document.getElementById('chart')?.remove();
        document.body.style.cssText = 'margin:0;background:#fff';
        const canvas = document.createElement('canvas');
        canvas.id = 'actual';
        canvas.style.cssText = `display:block;width:${w}px;height:${h}px`;
        const img = document.createElement('img');
        img.id = 'expected';
        img.style.cssText = `display:block;width:${w}px;height:${h}px`;
        document.body.append(canvas, img);
        await glue.fixture_render_scene(canvas, json, w, h, window.devicePixelRatio);
        img.src = svgUrl;
        await img.decode();
        await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      },
      { json: sceneJson(c, ROOT), svgUrl: `/${snapshotPath(c)}`, w: c.width, h: c.height, wasm: TRIMMED_URL },
    );
    const actual = PNG.sync.read(await page.locator('#actual').screenshot());
    const expected = PNG.sync.read(await page.locator('#expected').screenshot());
    expect([actual.width, actual.height]).toEqual([c.width, c.height]);
    expect([expected.width, expected.height]).toEqual([c.width, c.height]);
    const { threshold, maxDiffRatio } = toleranceOf(c);
    const diff = new PNG({ width: c.width, height: c.height });
    const mismatched = pixelmatch(actual.data, expected.data, diff.data, c.width, c.height, { threshold, includeAA: false });
    expect(mismatched / (c.width * c.height), `${mismatched} px differ from ${snapshotPath(c)}`).toBeLessThanOrEqual(maxDiffRatio);
    // The snapshot has a line in it; a blank canvas would differ by far more than the budget, but say so.
    expect(actual.data.some((v, i) => i % 4 === 3 && v !== 0)).toBe(true);
    expect(errors).toEqual([]);
  });

  test('with only line registered, createChart draws the same pixels as with the untrimmed wasm', async ({ page, browser }) => {
    const errors = consoleErrors(page);
    await open(page, TRIMMED_URL, ['line']);
    const trimmed = await drawLine(page);

    const other = await browser.newPage();
    try {
      await open(other, FULL_URL, ['line']);
      const full = await drawLine(other);
      expect(trimmed.length).toBeGreaterThan(2000);
      expect(trimmed === full, 'the trimmed wasm draws other pixels than the full one').toBe(true);
    } finally {
      await other.close();
    }
    expect(errors).toEqual([]);
  });

  test('with histogram registered too, createChart fails at build, logs the error and draws nothing', async ({ page }) => {
    const errors = consoleErrors(page);
    await open(page, TRIMMED_URL, ['line', 'histogram']);
    await page.evaluate(async () => {
      const { createChart } = await window.fixturePage.loadPackage('canvas');
      const { Gen } = (await import(/* @vite-ignore */ '/tests/fixtures/gen.ts')) as typeof import('../../../tests/fixtures/gen');
      const gen = new Gen(42);
      const values = Float64Array.from({ length: 1000 }, () => gen.normal());
      createChart(document.getElementById('chart')!, { type: 'histogram', data: { values } } as never);
    });
    // The missing export surfaces as a TypeError from the build call, reported with console.error (X3).
    await expect.poll(() => errors.length, { timeout: 0, message: 'no console.error for the missing histogram_build' }).toBeGreaterThan(0);
    expect(errors[0]).toContain('wasmchart:');
    expect(errors[0]).toMatch(/not a function|undefined/);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const blank = await page.evaluate(() => {
      const canvas = document.querySelector('#chart canvas') as HTMLCanvasElement;
      return canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.every((v) => v === 0);
    });
    expect(blank, 'the canvas has pixels').toBe(true);
  });
});
