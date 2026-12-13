import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

// The `line-only` fixture built with the canvas package and the latest supported Vite major, trimmed by
// the plugin, served by `vite preview` on 4176 (root config `webServer`). Run `pnpm build` first.
const ORIGIN = 'http://localhost:4176';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '.out', 'line-only');

function builtWasm(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.wasm'));
}

test.describe('trimmed Vite build', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-webgl2', 'runs in chromium-webgl2 only');
  });

  test('requests only the new wasm and draws the chart', async ({ page }) => {
    const built = builtWasm(OUT);
    expect(built).toHaveLength(1);
    const newBase = built[0]!.split(/[\\/]/).pop()!;

    const urls: string[] = [];
    const statuses = new Map<string, number>();
    page.on('request', (req) => {
      if (new URL(req.url()).pathname.endsWith('.wasm')) urls.push(req.url());
    });
    page.on('response', (res) => {
      if (new URL(res.url()).pathname.endsWith('.wasm')) statuses.set(res.url(), res.status());
    });
    await page.goto(`${ORIGIN}/`);

    // The series line is the only saturated colour on the canvas (axes and grid are grey). Poll until it is
    // drawn, then check the pixel at the middle of its bounding box, the centre of the plot, is painted.
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const canvas = document.querySelector('#chart canvas');
            if (!(canvas instanceof HTMLCanvasElement) || canvas.width === 0 || canvas.height === 0) return 'no-canvas';
            const ctx = canvas.getContext('2d');
            if (!ctx) return 'no-context';
            const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
            let minX = Infinity;
            let maxX = -1;
            let minY = Infinity;
            let maxY = -1;
            for (let i = 0; i < data.length; i += 4) {
              if (data[i + 3] === 0 || Math.abs(data[i]! - data[i + 2]!) < 80) continue;
              const p = i / 4;
              const x = p % canvas.width;
              const y = Math.floor(p / canvas.width);
              minX = Math.min(minX, x);
              maxX = Math.max(maxX, x);
              minY = Math.min(minY, y);
              maxY = Math.max(maxY, y);
            }
            if (maxX < 0) return 'blank';
            // A 5x5 window: the 2px line is antialiased.
            const cx = Math.round((minX + maxX) / 2);
            const cy = Math.round((minY + maxY) / 2);
            const { data: win } = ctx.getImageData(cx - 2, cy - 2, 5, 5);
            for (let i = 0; i < win.length; i += 4) {
              if (win[i + 3] !== 0 && !(win[i] === 255 && win[i + 1] === 255 && win[i + 2] === 255)) return 'drawn';
            }
            return 'plot-centre-blank';
          }),
        { intervals: [100], timeout: 15_000, message: 'the chart is drawn' },
      )
      .toBe('drawn');

    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]!).pathname.split('/').pop()).toBe(newBase);
    expect(statuses.get(urls[0]!)).toBe(200);
  });
});
