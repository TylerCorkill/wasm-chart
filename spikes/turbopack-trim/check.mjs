// Browser check for the Turbopack wasm-rewrite spike (WART-55). Not a Playwright spec:
// a plain Node script using the Playwright API, so the root Playwright config is untouched.
//
// Expects `next start -p 3055` to be serving the rewritten build and rewrite-result.json to
// exist. Prints one PASS/FAIL line per check and exits 0 once it has run to completion.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const ORIGIN = 'http://localhost:3055';
const { old: oldName, new: newName, urlPath, oldUrlPath } = JSON.parse(
  readFileSync(join(here, 'rewrite-result.json'), 'utf8'),
);

const report = (name, ok, detail = '') => console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ` (${detail})` : ''}`);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  const requests = [];
  const consoleErrors = [];
  page.on('request', (req) => requests.push(req.url()));
  page.on('console', (msg) => msg.type() === 'error' && consoleErrors.push(msg.text()));
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  await page.goto(`${ORIGIN}/`);

  // Poll the whole canvas every 100 ms, for up to 10 s, until any pixel differs from #ffffff.
  let drawn = false;
  let reason = 'no canvas in #chart after 10 s';
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => {
      const canvas = document.querySelector('#chart canvas');
      if (!(canvas instanceof HTMLCanvasElement)) return 'no-canvas';
      const ctx = canvas.getContext('2d');
      if (!ctx || canvas.width === 0 || canvas.height === 0) return 'blank';
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 0; i < data.length; i += 4) {
        // Unpainted canvas pixels are transparent; the theme background is opaque #ffffff.
        // Anything painted that is not the background counts as drawn.
        const painted = data[i + 3] !== 0;
        const white = data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255;
        if (painted && !white) return 'drawn';
      }
      return 'blank';
    });
    if (state === 'drawn') {
      drawn = true;
      break;
    }
    reason = state === 'no-canvas' ? 'no canvas in #chart after 10 s' : 'canvas stayed blank for 10 s';
    await page.waitForTimeout(100);
  }
  report('chart draws', drawn, drawn ? '' : `${reason}${consoleErrors.length ? `; console: ${consoleErrors.join(' | ')}` : ''}`);

  const wasmRequests = requests.filter((u) => u.endsWith('.wasm'));
  report('new name requested', requests.some((u) => u.endsWith(`/${newName}`)), `wasm requests: ${wasmRequests.join(', ') || 'none'}`);
  report('old name not requested', !requests.some((u) => u.includes(oldName)));

  // Headers (question 5): old URL must 404, new URL must 200.
  const oldRes = await fetch(`${ORIGIN}${oldUrlPath}`);
  const newRes = await fetch(`${ORIGIN}${urlPath}`);
  console.log(`headers: ${oldUrlPath} -> ${oldRes.status} cache-control: ${oldRes.headers.get('cache-control')}`);
  console.log(
    `headers: ${urlPath} -> ${newRes.status} cache-control: ${newRes.headers.get('cache-control')} content-type: ${newRes.headers.get('content-type')} etag: ${newRes.headers.get('etag')}`,
  );
  report('old URL 404 from next start', oldRes.status === 404, `status ${oldRes.status}`);
  report('new URL 200 from next start', newRes.status === 200, `status ${newRes.status}`);
} finally {
  await browser.close();
}
