import { expect, test } from '@playwright/test';
import { centrePixel, readPixel } from './helpers/pixels';

// The registered dummy chart (WART-28) drawn through the public API of @wasmchart/canvas with
// canvas.test.wasm, on the X15 fixture page (X7). Run `pnpm build:wasm:test` first.
// The @wasmchart/gpu case lives in gpu-clear.spec.ts (WART-9).
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const TEST_CHART = `${PAGE}packages/conformance/page/test-chart.html`;
const CANVAS = '#chart canvas';
// The page's `window.testChart` (packages/conformance/page/test-chart.ts).
interface TestWindow {
  testChart: { ready: Promise<void>; error?: string };
}
const WHITE = [255, 255, 255, 255];
const PALETTE_0 = [0x00, 0x72, 0xb2, 255]; // #0072B2

for (const deviceScaleFactor of [1, 2]) {
  test.describe(`deviceScaleFactor ${deviceScaleFactor}`, () => {
    test.use({ deviceScaleFactor });

    test('@wasmchart/canvas: createChart draws the dummy chart: white background, palette[0] in the middle', async ({
      page,
    }) => {
      await page.goto(TEST_CHART);
      await page.waitForFunction(() => 'testChart' in window);
      await page.evaluate(() => (window as unknown as TestWindow).testChart.ready);

      // Wait until the canvas has been drawn (no wall-clock limit, X5).
      await expect
        .poll(async () => {
          if ((await page.locator(CANVAS).count()) === 0) return 0;
          return (await centrePixel(page, CANVAS))[3];
        })
        .toBeGreaterThan(0);

      // Computed, not hard-coded: the container is 600x300 CSS px.
      const size = await page.evaluate((sel) => {
        const chart = document.getElementById('chart')!;
        const canvas = document.querySelector<HTMLCanvasElement>(sel)!;
        return {
          expected: [
            Math.round(chart.clientWidth * devicePixelRatio),
            Math.round(chart.clientHeight * devicePixelRatio),
          ],
          actual: [canvas.width, canvas.height],
        };
      }, CANVAS);
      expect(size.actual).toEqual(size.expected);

      const centre = await centrePixel(page, CANVAS);
      const corner = await readPixel(page, CANVAS, 1, 1);
      test.info().annotations.push({
        type: 'pixels',
        description: `dpr ${deviceScaleFactor}: backing ${size.actual.join('×')}, centre rgba(${centre}), (1,1) rgba(${corner})`,
      });
      expect(corner).toEqual(WHITE);
      expect(centre).toEqual(PALETTE_0);
    });
  });
}

test('an unregistered chart type throws before any canvas is created', async ({ page }) => {
  await page.goto(`${TEST_CHART}?spec=${encodeURIComponent('{"type":"histogram"}')}`);
  await page.waitForFunction(() => 'testChart' in window);
  await page.evaluate(() => (window as unknown as TestWindow).testChart.ready);
  expect(await page.evaluate(() => (window as unknown as TestWindow).testChart.error)).toBe(
    'type: chart "histogram" is not registered; import { histogram } and pass it to register()',
  );
  await expect(page.locator(CANVAS)).toHaveCount(0);
});
