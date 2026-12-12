import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { trimWasm } from '../../trim/src/index';
import { repoRoot } from './load-cases';

// The trimmed wasm (WART-43): the test canvas wasm (X15) with every chart but `line` removed, loaded by
// the public API on the fixture page with its own test glue (X7). `line` still draws what the committed
// `line-linear` snapshot shows; `histogram`, registered too, fails at build and draws nothing. Run
// `pnpm build:wasm:test` first. FIXTURE_PAGE points the spec at another fixture server.
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const ROOT = repoRoot();
const WASM_DIR = join(ROOT, 'packages/conformance/wasm');
const TRIMMED = join(WASM_DIR, 'trimmed', 'canvas.test.wasm');
const TRIMMED_URL = '/packages/conformance/wasm/trimmed/canvas.test.wasm';
const SNAPSHOT = '/tests/snapshots/conformance__line-linear.snap.svg';
const SIZE = { w: 640, h: 400 }; // the size of the snapshot (line-3x20, X11)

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

  /** Opens the fixture page, loads the trimmed wasm through the public API and registers `line` (and `histogram`). */
  async function open(page: Page, register: ('line' | 'histogram')[]): Promise<void> {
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
      { url: TRIMMED_URL, register, size: SIZE },
    );
  }

  function consoleErrors(page: Page): string[] {
    const errors: string[] = [];
    page.on('console', (m: ConsoleMessage) => {
      // The browser's own favicon request is not the chart's.
      if (m.type() === 'error' && !m.location().url.endsWith('/favicon.ico')) errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(e.message));
    return errors;
  }

  test('with only line registered, createChart draws the line-linear snapshot', async ({ page }) => {
    const errors = consoleErrors(page);
    await open(page, ['line']);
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
    const read = () => page.evaluate(() => (document.querySelector('#chart canvas') as HTMLCanvasElement).toDataURL());
    const drawn = () =>
      page.evaluate(() => {
        const c = document.querySelector('#chart canvas') as HTMLCanvasElement;
        return c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.some((v) => v !== 0);
      });
    await expect.poll(drawn, { timeout: 0, message: 'the line chart never drew' }).toBe(true);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const actual = PNG.sync.read(Buffer.from((await read()).split(',')[1]!, 'base64'));

    // The snapshot, drawn by the browser on a white page at the same size.
    await page.evaluate(
      async ({ url, size }) => {
        const img = document.createElement('img');
        img.id = 'expected';
        img.style.cssText = `display:block;position:absolute;left:0;top:0;width:${size.w}px;height:${size.h}px`;
        img.src = url;
        document.body.append(img);
        await img.decode();
      },
      { url: SNAPSHOT, size: SIZE },
    );
    const expected = PNG.sync.read(await page.locator('#expected').screenshot());
    expect([actual.width, actual.height]).toEqual([SIZE.w, SIZE.h]);
    expect([expected.width, expected.height]).toEqual([SIZE.w, SIZE.h]);

    // The canvas is transparent where nothing is drawn; compare it as it looks on the white page.
    const flat = Buffer.alloc(actual.data.length);
    for (let i = 0; i < actual.data.length; i += 4) {
      const a = actual.data[i + 3]! / 255;
      for (let c = 0; c < 3; c++) flat[i + c] = Math.round(actual.data[i + c]! * a + 255 * (1 - a));
      flat[i + 3] = 255;
    }
    const diff = new PNG({ width: SIZE.w, height: SIZE.h });
    const mismatched = pixelmatch(flat, expected.data, diff.data, SIZE.w, SIZE.h, { threshold: 0.1, includeAA: false });
    expect(mismatched / (SIZE.w * SIZE.h), `${mismatched} px differ from ${SNAPSHOT}`).toBeLessThanOrEqual(0.005);
    expect(errors).toEqual([]);
  });

  test('with histogram registered too, createChart fails at build, logs the error and draws nothing', async ({ page }) => {
    const errors = consoleErrors(page);
    await open(page, ['line', 'histogram']);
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
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      return data.every((v) => v === 0);
    });
    expect(blank, 'the canvas has pixels').toBe(true);
  });
});
