import { expect, test } from '@playwright/test';

// WART-14: the wasm `JsLocal` zone reads the same offsets as `Date.getTimezoneOffset`, in a
// DST-observing zone and in UTC. Runs on the X15 fixture page for both packages' test glue.
const PAGE = 'http://localhost:4174/';
const START = Date.UTC(2026, 0, 1);
const END = Date.UTC(2027, 0, 1);
// 100 instants from START to END inclusive.
const INSTANTS = Array.from({ length: 100 }, (_, i) => Math.floor(START + (i * (END - START)) / 99));

for (const timezoneId of ['America/New_York', 'UTC']) {
  test.describe(`timezoneId ${timezoneId}`, () => {
    test.use({ timezoneId });

    for (const pkg of ['canvas', 'gpu'] as const) {
      test(`${pkg}: fixture_zone_offset_ms equals -getTimezoneOffset() * 60000`, async ({ page }) => {
        await page.goto(PAGE);
        await page.waitForFunction(() => 'fixturePage' in window);
        const { actual, expected } = await page.evaluate(
          async ({ pkg, instants }) => {
            const glue = await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`);
            await glue.default({ module_or_path: `/packages/conformance/wasm/${pkg}.test.wasm` });
            return {
              // `+ 0` turns -0 into 0 so UTC's offsets compare as plain zeros.
              actual: instants.map((t) => glue.fixture_zone_offset_ms(t) + 0),
              expected: instants.map((t) => new Date(t).getTimezoneOffset() * -60000 + 0),
            };
          },
          { pkg, instants: INSTANTS },
        );
        expect(actual).toEqual(expected);
        if (timezoneId === 'UTC') expect(new Set(actual)).toEqual(new Set([0]));
        else expect(new Set(actual)).toEqual(new Set([-5 * 3_600_000, -4 * 3_600_000]));
      });
    }
  });
}
