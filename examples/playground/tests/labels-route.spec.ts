import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// `?fixture=empty-axes` (WART-22 route, package `canvas`) draws the scene's text marks as DOM
// labels (WART-23). Needs `pnpm build:wasm:test` first (X15). `firefox` and `webkit` are
// non-gating until WART-51 (X13).
const PLAYGROUND = process.env.PLAYGROUND_PAGE ?? 'http://localhost:5173/';

test('the fixture route draws one label span per Text mark inside .wc-labels', async ({ page }) => {
  const file = new URL('../../../tests/fixtures/empty-axes.scene.json', import.meta.url);
  const scene = JSON.parse(readFileSync(file, 'utf8')) as { marks: { kind: string }[] };
  const expected = scene.marks.filter((m) => m.kind === 'text').length;
  expect(expected).toBeGreaterThan(0);

  await page.goto(`${PLAYGROUND}?fixture=empty-axes&renderer=canvas`);
  await expect(page.locator('canvas#fixture-canvas')).toHaveCount(1);
  await expect(page.locator('.wc-label')).toHaveCount(expected);
  await expect(page.locator('.wc-labels .wc-label')).toHaveCount(expected);
  expect(await page.locator('.wc-labels').count()).toBe(1);
});
