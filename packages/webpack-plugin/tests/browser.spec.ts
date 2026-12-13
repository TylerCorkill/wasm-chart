import { expect, test } from '@playwright/test';

// The trimmed `line-only` canvas build, served by tests/serve.mjs on port 4175 (root config `webServer`).
// The Vitest suite builds the same output into tests/.out/line-only-canvas/.
// The ticket names (320, 200), but the plot area is shorter than the canvas (axis labels below it), so the
// middle of the y domain is at y = 189..190 and (320, 200) is background. D12: the pixel on the line.
const LINE_Y = 190;
const URL_ = 'http://localhost:4175/line-only-canvas/index.html';

test.describe('trimmed webpack build', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-webgl2', 'runs in chromium-webgl2 only');
  });

  test('draws the line chart from the trimmed wasm', async ({ page }) => {
    const wasm: string[] = [];
    page.on('request', (req) => {
      if (new URL(req.url()).pathname.endsWith('.wasm')) wasm.push(new URL(req.url()).pathname);
    });
    await page.goto(URL_);
    await expect
      .poll(
        () =>
          page.evaluate((y) => {
            const canvas = document.querySelector('#chart canvas');
            if (!(canvas instanceof HTMLCanvasElement)) return 'no-canvas';
            const ctx = canvas.getContext('2d');
            if (!ctx || canvas.width === 0) return 'blank';
            const [r, g, b, a] = ctx.getImageData(320, y, 1, 1).data;
            // The theme background is opaque #ffffff; the line is something else.
            return a !== 0 && !(r === 255 && g === 255 && b === 255) ? 'drawn' : 'blank';
          }, LINE_Y),
        { intervals: [100], timeout: 10_000, message: 'the canvas pixel at (320, 190) is not #ffffff' },
      )
      .toBe('drawn');
    expect(wasm).toHaveLength(1);
    expect(wasm[0]).toMatch(/\/canvas-[0-9a-f]{8}\.wasm$/);
  });
});
