import { expect, test } from '@playwright/test';
import { centrePixel } from './helpers/pixels';

// Runs in all four projects. The gpu steps check only the package and the canvas count,
// which don't depend on the backend (GPU pixels: gpu-clear.spec.ts).
const PLAYGROUND = 'http://localhost:5173/';
const CANVAS = '#chart canvas';
const WHITE = [255, 255, 255, 255];

async function expectWhiteCanvas(page: import('@playwright/test').Page) {
  await expect
    .poll(async () => ((await page.locator(CANVAS).count()) === 1 ? centrePixel(page, CANVAS) : null))
    .toEqual(WHITE);
}

test('switching between canvas and gpu re-renders without a reload', async ({ page }) => {
  await page.goto(`${PLAYGROUND}?renderer=canvas`);
  await expect(page.locator('#renderer input[value="canvas"]')).toBeChecked();
  await expectWhiteCanvas(page);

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
  await expect(page.locator(CANVAS)).toHaveCount(1);
  expect(navigations).toEqual([]);
  expect(await stillSamePage()).toBe(true);
  expect(urlChanges.at(-1)).toMatch(/\?renderer=gpu$/);
  test.info().annotations.push({ type: 'backend', description: (await page.locator('#status').textContent()) ?? '' });

  await page.locator('#renderer input[value="canvas"]').check();
  await expect(page.locator('#status')).toContainText('package: canvas · backend: canvas2d');
  await expectWhiteCanvas(page);
  expect(navigations).toEqual([]);
  expect(await stillSamePage()).toBe(true);
});

test('a spec parse error keeps the chart; a valid spec re-renders', async ({ page }) => {
  await page.goto(`${PLAYGROUND}?renderer=canvas`);
  await expectWhiteCanvas(page);
  await page.locator(CANVAS).evaluate((c) => c.setAttribute('data-test-old', ''));

  const spec = page.locator('#spec');
  await spec.fill('');
  await spec.pressSequentially('{ "a": 1');
  await expect(page.locator('#spec-error')).not.toBeEmpty();
  await expect(page.locator(`${CANVAS}[data-test-old]`)).toHaveCount(1);

  await spec.pressSequentially(' }');
  await expect(page.locator('#spec-error')).toBeEmpty();
  await expect(page.locator(`${CANVAS}[data-test-old]`)).toHaveCount(0);
  await expect(page.locator(CANVAS)).toHaveCount(1);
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
