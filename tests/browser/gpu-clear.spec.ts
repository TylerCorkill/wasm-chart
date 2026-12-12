import { expect, test, type Page } from '@playwright/test';
import { screenshotCentrePixel } from './helpers/pixels';

// The dummy chart (WART-28) drawn through @wasmchart/gpu with gpu.test.wasm, on the X15 fixture
// page (X7): the backend choice and the first draw. Run `pnpm build:wasm:test` first.
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const TEST_CHART = `${PAGE}packages/conformance/page/test-chart.html`;
const CANVAS = '#chart canvas';
const WEBGPU_UNAVAILABLE = 'wasmchart: WebGPU is not available (init({ gpu: { backend: "webgpu" } }))';
const PALETTE_0 = [0x00, 0x72, 0xb2]; // #0072B2

test.beforeEach(({}, testInfo) => {
  // GPU assertions run in the Chromium lanes only until WART-51
  // (https://linear.app/theboiler/issue/WART-51).
  test.skip(!testInfo.project.name.startsWith('chromium-'), 'GPU cases are Chromium-only until WART-51');
});

async function expectGpuChart(page: Page, query: string, backend: 'webgpu' | 'webgl2') {
  await page.goto(`${TEST_CHART}?pkg=gpu&${query}`);
  const canvas = page.locator(CANVAS);
  await expect(canvas).toHaveAttribute('data-wasmchart-backend', backend);
  await expect(page.locator('#status')).toContainText(`backend: ${backend}`);
  test.info().annotations.push({ type: 'backend', description: backend });
  // A WebGPU canvas reads blank from the page on the CI runner (software compositing), so the
  // pixels are asserted on the WebGL2 route only.
  if (backend === 'webgpu') return;
  await expect
    .poll(async () => {
      const [r, g, b] = await screenshotCentrePixel(page, CANVAS);
      return [r, g, b].map((c, i) => Math.abs(c - PALETTE_0[i]!) <= 2);
    })
    .toEqual([true, true, true]);
}

test('auto resolves the backend and draws the dummy chart', async ({ page }, testInfo) => {
  // auto: WebGPU where an adapter exists, WebGL2 when WebGPU is disabled.
  const expected = testInfo.project.name === 'chromium-webgpu' ? 'webgpu' : 'webgl2';
  await expectGpuChart(page, 'gpuBackend=auto', expected);
});

test('forcing WebGL2 draws the dummy chart', async ({ page }) => {
  await expectGpuChart(page, 'gpuBackend=webgl2', 'webgl2');
});

test('forcing webgpu without WebGPU logs the SDK error and stays pending', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-webgl2', 'WebGPU exists in this project');
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.goto(`${TEST_CHART}?pkg=gpu&gpuBackend=webgpu`);
  await expect
    .poll(() => errors.find((e) => e.startsWith('wasmchart:') && e.includes(WEBGPU_UNAVAILABLE)) ?? null)
    .not.toBeNull();
  await expect(page.locator('#status')).toHaveText('package: gpu · backend: pending');
  await expect(page.locator(CANVAS)).not.toHaveAttribute('data-wasmchart-backend');
  test.info().annotations.push({ type: 'backend', description: 'forced webgpu: unavailable (expected)' });
});
