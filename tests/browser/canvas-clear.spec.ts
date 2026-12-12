import { expect, test } from '@playwright/test';
import { centrePixel, readPixel } from './helpers/pixels';

const PLAYGROUND = 'http://localhost:5173/';
const CANVAS = '#chart canvas';
const WHITE = [255, 255, 255, 255];

for (const deviceScaleFactor of [1, 2]) {
  test.describe(`deviceScaleFactor ${deviceScaleFactor}`, () => {
    test.use({ deviceScaleFactor });

    test('@wasmchart/canvas: createChart clears the canvas to the light background', async ({ page }) => {
      await page.goto(PLAYGROUND);

      // Wait until the canvas exists and has been drawn (no wall-clock limit, X5).
      await expect
        .poll(async () => {
          if ((await page.locator(CANVAS).count()) === 0) return 0;
          return (await centrePixel(page, CANVAS))[3];
        })
        .toBeGreaterThan(0);

      // Computed, not hard-coded: WART-9 may resize the container.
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
      expect(centre).toEqual(WHITE);
      expect(corner).toEqual(WHITE);
    });

    // WART-9 wires the gpu package's createChart to the wgpu clear; it should replace or
    // un-skip this case (https://linear.app/theboiler/issue/WART-9).
    test.skip('@wasmchart/gpu: createChart clears the canvas', async () => {});
  });
}
