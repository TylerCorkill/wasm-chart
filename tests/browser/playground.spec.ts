import { expect, test } from '@playwright/test';

// Runs in all four projects. The gpu steps check only the package, which doesn't depend on the
// backend (GPU pixels: gpu-clear.spec.ts).
const PLAYGROUND = 'http://localhost:5173/';

// No chart type is registered in the playground until WART-30, so the default spec shows the
// registry error instead of a chart.
const NO_TYPE = 'type: missing chart type';

test('switching between canvas and gpu re-renders without a reload', async ({ page }) => {
  await page.goto(`${PLAYGROUND}?renderer=canvas`);
  await expect(page.locator('#renderer input[value="canvas"]')).toBeChecked();
  await expect(page.locator('#spec-error')).toHaveText(NO_TYPE);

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
  await expect(page.locator('#spec-error')).toHaveText(NO_TYPE);
  expect(navigations).toEqual([]);
  expect(await stillSamePage()).toBe(true);
  expect(urlChanges.at(-1)).toMatch(/\?renderer=gpu$/);
  test.info().annotations.push({ type: 'backend', description: (await page.locator('#status').textContent()) ?? '' });

  await page.locator('#renderer input[value="canvas"]').check();
  await expect(page.locator('#status')).toContainText('package: canvas · backend: canvas2d');
  await expect(page.locator('#spec-error')).toHaveText(NO_TYPE);
  expect(navigations).toEqual([]);
  expect(await stillSamePage()).toBe(true);
});

test('a JSON parse error is shown; a valid JSON spec goes to createChart', async ({ page }) => {
  await page.goto(`${PLAYGROUND}?renderer=canvas`);
  await expect(page.locator('#spec-error')).toHaveText(NO_TYPE);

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
