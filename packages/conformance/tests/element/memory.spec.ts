import { expect, test } from '@playwright/test';

// The element must not grow the wasm memory in steady state (WART-42): data updates, resizes and
// hovers on one line chart of 10,000 points, then `el.remove()` frees the handle. Chromium with the
// WebGL2 route and the canvas test wasm, on the X15 fixture page `element-memory.html`.
// FIXTURE_PAGE points the spec at another fixture server.
const BASE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const PAGE = new URL('packages/conformance/page/element-memory.html', BASE).href;

interface MemoryPage {
  ready: Promise<void>;
  dataUpdate(): Promise<void>;
  resize(): Promise<void>;
  whenRendered(): Promise<void>;
  bytes(): number;
  liveHandles(): number;
  remove(): void;
}
declare global {
  interface Window {
    memoryPage: MemoryPage;
  }
}

// ~1,300 redraws of 10,000 points on a software GL stack take minutes.
test.describe.configure({ timeout: 900_000 });

test('1,000 data updates, 20 resizes and 200 hovers leave the wasm memory size unchanged', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-webgl2', 'one Chromium run is enough for the memory check');
  await page.goto(PAGE);
  await page.waitForFunction(() => 'memoryPage' in window);
  await page.evaluate(() => window.memoryPage.ready);

  const hover = async (i: number) => {
    const box = (await page.locator('wasm-chart canvas').boundingBox())!;
    // A point inside the plot, moved along so every hover is a new position.
    await page.mouse.move(box.x + 80 + ((i * 17) % Math.max(box.width - 120, 1)), box.y + 60 + ((i * 13) % 120));
    await page.evaluate(() => window.memoryPage.whenRendered());
  };
  const dataUpdates = (n: number) =>
    page.evaluate(async (n) => {
      for (let i = 0; i < n; i++) await window.memoryPage.dataUpdate();
    }, n);
  const resizes = (n: number) =>
    page.evaluate(async (n) => {
      for (let i = 0; i < n; i++) await window.memoryPage.resize();
    }, n);

  // Warm-up.
  await dataUpdates(100);
  await resizes(2);
  for (let i = 0; i < 20; i++) await hover(i);
  await page.evaluate(() => window.memoryPage.whenRendered());
  const before = await page.evaluate(() => window.memoryPage.bytes());

  await dataUpdates(1000);
  await resizes(20);
  for (let i = 0; i < 200; i++) await hover(i);
  await page.evaluate(() => window.memoryPage.whenRendered());
  const after = await page.evaluate(() => window.memoryPage.bytes());

  expect(after).toBe(before);
  expect(await page.evaluate(() => window.memoryPage.liveHandles())).toBe(1);
  await page.evaluate(() => window.memoryPage.remove());
  // No chart is left to ask: the page's own count of live handles comes from the glue.
  const live = await page.evaluate(async () => {
    const glue = (await import(/* @vite-ignore */ '/packages/conformance/wasm/canvas.test.js')) as { fixture_debug_counters(): { liveHandles: number } };
    return glue.fixture_debug_counters().liveHandles;
  });
  expect(live).toBe(0);
});
