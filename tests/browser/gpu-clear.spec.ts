import { expect, test, type Page } from '@playwright/test';
import { screenshotCentrePixel } from './helpers/pixels';

const PLAYGROUND = 'http://localhost:5173/';
const CANVAS = '#chart canvas';
const WEBGPU_UNAVAILABLE = 'wasmchart: WebGPU is not available (init({ gpu: { backend: "webgpu" } }))';

test.beforeEach(({}, testInfo) => {
  // GPU assertions run in the Chromium lanes only until WART-51
  // (https://linear.app/theboiler/issue/WART-51).
  test.skip(!testInfo.project.name.startsWith('chromium-'), 'GPU cases are Chromium-only until WART-51');
});

async function expectGpuClear(page: Page, query: string, backend: 'webgpu' | 'webgl2') {
  await page.goto(`${PLAYGROUND}${query}`);
  const canvas = page.locator(CANVAS);
  await expect(canvas).toHaveAttribute('data-wasmchart-backend', backend);
  await expect(page.locator('#status')).toContainText(`backend: ${backend}`);
  const [r, g, b] = await screenshotCentrePixel(page, CANVAS);
  test.info().annotations.push(
    { type: 'backend', description: backend },
    { type: 'pixels', description: `${query}: centre rgb(${r},${g},${b})` },
  );
  for (const c of [r, g, b]) expect(Math.abs(c - 255)).toBeLessThanOrEqual(2);
}

test('?renderer=gpu resolves the backend and clears to white', async ({ page }, testInfo) => {
  // auto: WebGPU where an adapter exists, WebGL2 when WebGPU is disabled.
  const expected = testInfo.project.name === 'chromium-webgpu' ? 'webgpu' : 'webgl2';
  await expectGpuClear(page, '?renderer=gpu', expected);
});

test('?renderer=gpu-webgl2 forces WebGL2 and clears to white', async ({ page }) => {
  await expectGpuClear(page, '?renderer=gpu-webgl2', 'webgl2');
});

test('forcing webgpu without WebGPU logs the SDK error and stays pending', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-webgl2', 'WebGPU exists in this project');
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.goto(`${PLAYGROUND}?renderer=gpu&gpuBackend=webgpu`);
  await expect
    .poll(() => errors.find((e) => e.startsWith('wasmchart:') && e.includes(WEBGPU_UNAVAILABLE)) ?? null)
    .not.toBeNull();
  await expect(page.locator('#status')).toHaveText('package: gpu · backend: pending');
  await expect(page.locator(CANVAS)).not.toHaveAttribute('data-wasmchart-backend');
  test.info().annotations.push({ type: 'backend', description: 'forced webgpu: unavailable (expected)' });
});
