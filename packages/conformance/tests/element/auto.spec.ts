import { expect, test } from '@playwright/test';
import { screenshotCentrePixel } from '../../../../tests/browser/helpers/pixels';

// One script tag from a CDN gives a working chart (WART-42): the release build of each package,
// extracted from `pnpm pack` and served by `static-server.mjs` on port 4180 (see the root
// Playwright config's `webServer`). No X15 alias, no test wasm, no hooks. Run `pnpm build` first.
const PAGES = [
  { pkg: 'canvas', url: 'http://localhost:4180/index.html' },
  { pkg: 'gpu', url: 'http://localhost:4180/index-gpu.html' },
] as const;

for (const { pkg, url } of PAGES) {
  test(`${pkg}: /auto.js draws a histogram with no other script`, async ({ page, browserName }, testInfo) => {
    test.skip(pkg === 'gpu' && browserName !== 'chromium', 'the gpu package needs WebGPU or WebGL2, absent from CI runners outside chromium');
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.location().url.endsWith('/favicon.ico')) errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(e.message));

    const wasmResponse = page.waitForResponse((r) => r.url().endsWith(`/dist/${pkg}.wasm`));
    await page.goto(url);
    await expect(page.locator('wasm-chart canvas')).toHaveCount(1);
    // The wasm is the one next to the dist chunk, served as application/wasm.
    const wasm = await wasmResponse;
    expect(wasm.headers()['content-type']).toBe('application/wasm');

    if (pkg === 'gpu' && testInfo.project.name === 'chromium-webgpu' && process.env.CI) {
      await page.waitForFunction(() => document.querySelector('wasm-chart canvas')?.getAttribute('data-wasmchart-backend'));
      testInfo.annotations.push({ type: 'skipped-pixels', description: 'WebGPU canvas readback is blank on the CI runner' });
      return;
    }
    // Until the chart has drawn, the plot centre is the background; the test timeout ends a stuck run.
    await expect
      .poll(async () => (await screenshotCentrePixel(page, 'wasm-chart')).slice(0, 3).join(','), { timeout: 0 })
      .not.toBe('255,255,255');
    expect(errors.filter((e) => !e.includes('gpu device lost'))).toEqual([]);
  });
}
