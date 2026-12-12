import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

// Every committed SVG snapshot (WART-21, `tests/snapshots/*.snap.svg`) must decode in the
// browser. Needs no wasm and no server: files are read in Node and loaded as data: URLs.
// Playwright runs from the repo root (root playwright.config.ts).
const DIR = join(process.cwd(), 'tests', 'snapshots');
const files = readdirSync(DIR)
  .filter((f) => f.endsWith('.snap.svg'))
  .sort();

test('there are SVG snapshots to decode', () => {
  expect(files.length).toBeGreaterThan(0);
});

test('every SVG snapshot decodes as an image', async ({ page }) => {
  await page.goto('about:blank');
  const urls = files.map(
    (f) => `data:image/svg+xml;base64,${readFileSync(join(DIR, f)).toString('base64')}`,
  );
  const widths = await page.evaluate(async (list) => {
    const out: number[] = [];
    for (const src of list) {
      const img = new Image();
      img.src = src;
      await img.decode();
      out.push(img.naturalWidth);
    }
    return out;
  }, urls);
  expect(widths).toHaveLength(files.length);
  widths.forEach((w, i) => expect(w, files[i]).toBeGreaterThan(0));
});
