import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

// The histogram chart (WART-34) through the public API of each package: `register(histogram)` then
// `createChart` with inline columns, test wasm on the X15 fixture page (X7). Run
// `pnpm build:wasm:test` first. FIXTURE_PAGE points the spec at another fixture server.
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const CANVAS = '#chart canvas';
const PALETTE_0 = [0x00, 0x72, 0xb2, 255]; // #0072B2

type Pkg = 'canvas' | 'gpu';

/** Whether any pixel of the PNG is exactly `rgba`. */
function hasPixel(png: Buffer, rgba: number[]): boolean {
  const { data } = PNG.sync.read(png);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === rgba[0] && data[i + 1] === rgba[1] && data[i + 2] === rgba[2] && data[i + 3] === rgba[3]) return true;
  }
  return false;
}

async function create(page: Page, pkg: Pkg): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
  await page.evaluate(
    async ({ pkg }) => {
      const { init, createChart, register, histogram } = await window.fixturePage.loadPackage(pkg);
      await (init as (o: object) => Promise<void>)({ wasm: `/packages/conformance/wasm/${pkg}.test.wasm` });
      const { Gen } = (await import(/* @vite-ignore */ '/tests/fixtures/gen.ts')) as typeof import('../../../tests/fixtures/gen');
      // normal1000: 1000 normal() draws from a seed-42 generator (X11).
      const gen = new Gen(42);
      const values = Float64Array.from({ length: 1000 }, () => gen.normal());
      register(histogram);
      createChart(document.getElementById('chart')!, { type: 'histogram', data: { values } } as never);
    },
    { pkg },
  );
}

for (const pkg of ['canvas', 'gpu'] as const) {
  {
    test(`${pkg}: normal1000 through createChart draws #0072B2 and logs no console error`, async ({ page }, testInfo) => {
      const errors: string[] = [];
      page.on('console', (m: ConsoleMessage) => {
        // The browser's own favicon request is not the chart's.
        if (m.type() === 'error' && !m.location().url.endsWith('/favicon.ico')) errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(e.message));

      await create(page, pkg);

      if (pkg === 'gpu' && testInfo.project.name === 'chromium-webgpu' && process.env.CI) {
        // The GitHub runner's software WebGPU stack reads a canvas blank (screenshot and
        // drawImage alike), so the WebGL2 lane gates the GPU pixels there (WART-51).
        await page.waitForFunction(() => document.querySelector('#chart canvas')?.getAttribute('data-wasmchart-backend'));
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        testInfo.annotations.push({ type: 'skipped-pixels', description: 'WebGPU canvas readback is blank on the CI runner' });
        // The same stack also loses its device after a frame, which the engine reports.
        expect(errors.filter((e) => !e.includes('gpu device lost'))).toEqual([]);
        return;
      }

      // Until the chart has drawn, the canvas holds no series pixel; the test timeout ends a stuck run (X5).
      await expect
        .poll(async () => ((await page.locator(CANVAS).count()) === 0 ? false : hasPixel(await page.locator(CANVAS).screenshot(), PALETTE_0)), {
          timeout: 0,
          message: `no exact #0072B2 pixel in the ${pkg} canvas`,
        })
        .toBe(true);
      expect(errors).toEqual([]);
    });
  }
}
