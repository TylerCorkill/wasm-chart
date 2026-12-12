import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

// The trimmed Turbopack build, served by `next start -p 3056` (root config `webServer`, enabled by
// WASMCHART_TURBOPACK=1). The build and trim are done by prepare-turbopack.mjs.
const ORIGIN = 'http://localhost:3056';
// Read inside the test: the webServer (prepare-turbopack.mjs) may create the file after the spec is loaded.
const readPrepared = () =>
  JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), '.tmp', 'next-turbopack-line-only', 'prepared.json'), 'utf8'),
  ) as { before: string[]; after: string[] };
const urlOf = (rel: string) => `/_next/${rel}`;

test.describe('trimmed Turbopack build', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-webgl2', 'runs in chromium-webgl2 only');
  });

  test('serves the new wasm, 404s the old one, draws the chart', async ({ page, request }) => {
    const prepared = readPrepared();
    expect(prepared.before).toHaveLength(1);
    expect(prepared.after).toHaveLength(1);
    const oldUrl = urlOf(prepared.before[0]!);
    const newUrl = urlOf(prepared.after[0]!);

    expect((await request.get(`${ORIGIN}${oldUrl}`)).status()).toBe(404);
    expect((await request.get(`${ORIGIN}${newUrl}`)).status()).toBe(200);

    const requests: string[] = [];
    page.on('request', (req) => requests.push(req.url()));
    await page.goto(`${ORIGIN}/`);

    // Poll the whole canvas every 100 ms, for up to 10 s, until any pixel differs from #ffffff.
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const canvas = document.querySelector('#chart canvas');
            if (!(canvas instanceof HTMLCanvasElement)) return 'no-canvas';
            const ctx = canvas.getContext('2d');
            if (!ctx || canvas.width === 0 || canvas.height === 0) return 'blank';
            const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            for (let i = 0; i < data.length; i += 4) {
              // Unpainted pixels are transparent; the theme background is opaque #ffffff.
              const painted = data[i + 3] !== 0;
              const white = data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255;
              if (painted && !white) return 'drawn';
            }
            return 'blank';
          }),
        { intervals: [100], timeout: 10_000, message: 'the canvas has a non-background pixel' },
      )
      .toBe('drawn');

    const wasm = requests.filter((u) => new URL(u).pathname.endsWith('.wasm')).map((u) => new URL(u).pathname);
    expect(wasm).toEqual([newUrl]);
  });
});
