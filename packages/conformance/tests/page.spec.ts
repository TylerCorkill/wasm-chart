import { expect, test } from '@playwright/test';
import { centrePixel, readPixel } from '../../../tests/browser/helpers/pixels';

const PAGE = 'http://localhost:4174/';
const WHITE = [255, 255, 255, 255];

for (const pkg of ['canvas', 'gpu'] as const) {
  test(`${pkg}: the page loads the ${pkg} test glue and wasm`, async ({ page }) => {
    await page.goto(PAGE);
    const version = await page.evaluate(async (pkg) => {
      const glue = await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`);
      await glue.default({ module_or_path: `/packages/conformance/wasm/${pkg}.test.wasm` });
      return glue.version() as string;
    }, pkg);
    expect(version).toBe('0.0.0');
  });
}

test('the alias maps each package glue specifier to its test glue', async ({ page }) => {
  await page.goto(PAGE);
  const urls = await page.evaluate(() => window.fixturePage.glueUrls);
  expect(new URL(urls.canvas, PAGE).pathname).toMatch(/\/packages\/conformance\/wasm\/canvas\.test\.js$/);
  expect(new URL(urls.gpu, PAGE).pathname).toMatch(/\/packages\/conformance\/wasm\/gpu\.test\.js$/);
});

test('canvas: createChart from source through the alias draws a registered chart', async ({ page }) => {
  await page.goto(PAGE);
  await page.evaluate(async () => {
    const { init, createChart, register, defineChart } = await window.fixturePage.loadPackage('canvas');
    await init({ wasm: '/packages/conformance/wasm/canvas.test.wasm' });
    register(defineChart('dummy', (w) => w.dummy_build, { a11yName: 'Dummy chart' }));
    createChart(document.getElementById('chart')!, { type: 'dummy', value: 1 } as never);
  });
  const canvas = '#chart canvas';
  await expect
    .poll(async () => ((await page.locator(canvas).count()) === 0 ? 0 : (await centrePixel(page, canvas))[3]))
    .toBeGreaterThan(0);
  expect(await centrePixel(page, canvas)).toEqual([0x00, 0x72, 0xb2, 255]); // palette[0]
  expect(await readPixel(page, canvas, 1, 1)).toEqual(WHITE);
});
