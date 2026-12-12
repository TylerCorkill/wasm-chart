import { expect, test } from '@playwright/test';

// Runs in all four projects. The gpu steps check only the package, which doesn't depend on the
// backend (GPU pixels: gpu-clear.spec.ts).
const PLAYGROUND = 'http://localhost:5173/';

// The playground registers the line chart (WART-30) and starts on the `line-3x20` fixture, so the
// default spec draws without an error. A spec without a type shows the registry's error.
const NO_TYPE = 'type: missing chart type';

test('switching between canvas and gpu re-renders without a reload', async ({ page }) => {
  await page.goto(`${PLAYGROUND}?renderer=canvas`);
  await expect(page.locator('#renderer input[value="canvas"]')).toBeChecked();
  await expect(page.locator('#spec-error')).toHaveText('');
  await expect(page.locator('#chart canvas')).toHaveCount(1);

  // "No reload": framenavigated also fires for the page's own history.replaceState (a
  // same-document URL change), so a reload is detected as a main-frame navigation *request*,
  // backed by a marker on window that a reload would wipe.
  const navigations: string[] = [];
  page.on('request', (req) => {
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) navigations.push(req.url());
  });
  const urlChanges: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) urlChanges.push(frame.url());
  });
  await page.evaluate(() => ((window as unknown as { __noReload: boolean }).__noReload = true));
  const stillSamePage = () => page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload === true);

  await page.locator('#renderer input[value="gpu"]').check();
  await expect(page.locator('#status')).toContainText('package: gpu');
  await expect(page.locator('#spec-error')).toHaveText('');
  await expect(page.locator('#chart canvas')).toHaveCount(1);
  expect(navigations).toEqual([]);
  expect(await stillSamePage()).toBe(true);
  expect(urlChanges.at(-1)).toMatch(/\?renderer=gpu$/);
  test.info().annotations.push({ type: 'backend', description: (await page.locator('#status').textContent()) ?? '' });

  await page.locator('#renderer input[value="canvas"]').check();
  await expect(page.locator('#status')).toContainText('package: canvas · backend: canvas2d');
  await expect(page.locator('#spec-error')).toHaveText('');
  await expect(page.locator('#chart canvas')).toHaveCount(1);
  expect(navigations).toEqual([]);
  expect(await stillSamePage()).toBe(true);
});

test('a JSON parse error is shown; a valid JSON spec goes to createChart', async ({ page }) => {
  await page.goto(`${PLAYGROUND}?renderer=canvas`);
  await expect(page.locator('#spec-error')).toHaveText('');

  const spec = page.locator('#spec');
  await spec.fill('');
  await spec.pressSequentially('{ "a": 1');
  await expect(page.locator('#spec-error')).not.toHaveText(NO_TYPE);
  await expect(page.locator('#spec-error')).not.toBeEmpty();

  await spec.pressSequentially(' }');
  await expect(page.locator('#spec-error')).toHaveText(NO_TYPE);
});

test('an unknown renderer falls back to canvas', async ({ page }) => {
  await page.goto(`${PLAYGROUND}?renderer=foo`);
  await expect(page.locator('#renderer input[value="canvas"]')).toBeChecked();
  await expect(page).toHaveURL(/\?renderer=canvas$/);
});

test('?renderer=gpu checks the gpu radio; no query checks canvas', async ({ page }) => {
  await page.goto(`${PLAYGROUND}?renderer=gpu`);
  await expect(page.locator('#renderer input[value="gpu"]')).toBeChecked();
  await page.goto(PLAYGROUND);
  await expect(page.locator('#renderer input[value="canvas"]')).toBeChecked();
});

test('the curve select rewrites the spec and re-renders into a fresh child', async ({ page }) => {
  await page.goto(`${PLAYGROUND}?renderer=canvas`);
  await expect(page.locator('#chart canvas')).toHaveCount(1);
  const specCurve = async () => JSON.parse(await page.locator('#spec').inputValue()).curve;
  expect(await specCurve()).toBeUndefined();

  for (const curve of ['step', 'monotone', 'linear']) {
    const old = await page.locator('#chart > div').elementHandle();
    await page.locator('#curve').selectOption(curve);
    expect(await specCurve()).toBe(curve);
    await expect(page.locator('#chart canvas')).toHaveCount(1);
    await expect(page.locator('#spec-error')).toHaveText('');
    const current = await page.locator('#chart > div').elementHandle();
    expect(await current!.evaluate((el, prev) => el === prev, old)).toBe(false);
  }
});

// A forced WebGPU without an adapter rejects `init` (WART-39); the playground shows the error
// and creates no chart. Only the WebGPU-less lane.
test('forced webgpu without WebGPU shows the init error and creates no chart', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-webgl2', 'WebGPU exists in this project');
  await page.goto(`${PLAYGROUND}?renderer=gpu&gpuBackend=webgpu`);
  await expect(page.locator('#spec-error')).toContainText('WebGPU is not available');
  await expect(page.locator('#status')).toHaveText('package: gpu · backend: pending');
  await expect(page.locator('#chart canvas')).toHaveCount(0);
});
