import { expect, test } from '@playwright/test';

interface SmokeResult {
  canvasInit: boolean;
  gpuInit: boolean;
  webgpuAdapter: boolean;
  webgl2: boolean;
  errors: string[];
}

test('both packages load their wasm and the browser has the expected graphics support', async ({ page }, testInfo) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  await page.goto('http://localhost:4173/');
  const result = page.locator('#result');
  await expect(result).not.toBeEmpty();
  const r = JSON.parse((await result.textContent()) ?? '') as SmokeResult;
  const project = testInfo.project.name;
  testInfo.annotations.push({ type: 'smoke-result', description: JSON.stringify(r) });

  // Packages are parametrised by the result fields: canvasInit and gpuInit (T1).
  expect(r.canvasInit, 'canvas package init').toBe(true);
  expect(r.gpuInit, 'gpu package init').toBe(true);
  expect(r.errors).toEqual([]);
  expect(consoleErrors).toEqual([]);

  if (project === 'chromium-webgpu') {
    expect(r.webgl2).toBe(true);
    expect(r.webgpuAdapter, 'WebGPU adapter on this runner').toBe(true);
  } else if (project === 'chromium-webgl2') {
    expect(r.webgl2).toBe(true);
    expect(r.webgpuAdapter).toBe(false);
  } else {
    testInfo.annotations.push({ type: 'webgl2', description: String(r.webgl2) });
    // Playwright's Firefox has no WebGL2 on the headless GitHub-hosted Linux runner, so the
    // assertion is skipped there. Revisit when Firefox becomes gating: WART-51
    // (https://linear.app/theboiler/issue/WART-51).
    if (!(project === 'firefox' && process.env.CI)) {
      expect(r.webgl2, `${project} WebGL2`).toBe(true);
    }
  }
});
