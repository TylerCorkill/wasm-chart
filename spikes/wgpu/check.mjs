#!/usr/bin/env node
// WART-7: loads the spike page in installed Chrome (headed) in both modes and checks that both
// canvases were cleared to the right colour through one device. Starts its own Vite server.
import { existsSync } from 'node:fs';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
if (!existsSync(join(root, 'packages', 'gpu', 'wasm', 'gpu.js'))) {
  console.error('run pnpm build:wasm first');
  process.exit(1);
}

const EXPECT = { c1: [255, 0, 0], c2: [0, 0, 255] };
const failures = [];
const server = await createServer({
  root: here,
  configFile: false,
  logLevel: 'error',
  server: { port: 0, fs: { allow: [root] } },
});
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: 'chrome', headless: false });
try {
  console.log(`Chrome ${browser.version()}`);
  for (const mode of ['webgpu', 'webgl2']) {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    await page.goto(mode === 'webgl2' ? `${url}?backend=webgl2` : url);
    const status = page.locator('#status');
    await status.filter({ hasText: /devices:|error:/ }).waitFor();
    const text = (await status.textContent()) ?? '';
    console.log(`\n[${mode}]\n${text}`);
    if (!text.startsWith(`backend: ${mode}`)) failures.push(`${mode}: status is "${text.split('\n')[0]}"`);
    if (!text.includes('devices: 1')) failures.push(`${mode}: expected "devices: 1"`);
    for (const [id, want] of Object.entries(EXPECT)) {
      const shot = await page.locator(`#${id}`).screenshot();
      const got = await page.evaluate(async (b64) => {
        const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(img.width, img.height);
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        return [...ctx.getImageData(Math.floor(img.width / 2), Math.floor(img.height / 2), 1, 1).data];
      }, shot.toString('base64'));
      const ok = want.every((v, i) => Math.abs(v - got[i]) <= 2);
      console.log(`${id} centre pixel rgba(${got.join(',')}) ${ok ? 'ok' : `FAIL (want rgb(${want.join(',')}))`}`);
      if (!ok) failures.push(`${mode}: ${id} centre is rgba(${got.join(',')})`);
    }
    await page.screenshot({ path: join(root, 'docs', 'spikes', `wgpu-${mode}.png`) });
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
if (failures.length) {
  console.error(`\nFAIL\n${failures.map((f) => `  - ${f}`).join('\n')}`);
  process.exit(1);
}
console.log('\nok: both modes cleared both canvases through one device');
