// Playwright specs over the built docs site (WART-53). They run only in docs.yml, in the
// chromium-webgl2 project, with DOCS_SITE=1 (see playwright.config.ts); the site is built once first.
import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const BASE = 'http://localhost:4179/Wasm-chart';
const DIST = fileURLToPath(new URL('../.vitepress/dist/', import.meta.url));
const WARNINGS = fileURLToPath(new URL('../../docs/warnings.md', import.meta.url));

if (!existsSync(DIST)) throw new Error('docs-site is not built: run `pnpm --filter docs-site build` first');

/** Every built page except the 404 page, as a route under the base. */
const pages = readdirSync(DIST)
  .filter((f) => f.endsWith('.html') && f !== '404.html')
  .map((f) => ({ file: f, route: f === 'index.html' ? '/' : `/${f.slice(0, -'.html'.length)}` }));

type Marked = Element & { __wasmchartChart?: unknown };

/** True when the PNG has a pixel that is not #ffffff. */
function hasNonWhitePixel(png: Buffer): boolean {
  const { data } = PNG.sync.read(png);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) return true;
  }
  return false;
}

/** Collects console errors and page errors; nothing else (warnings are allowed). */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

/** What each example prints, once it has rendered (examples that print a result into the page). */
const PRINTS: Record<string, RegExp> = {
  'chart-to-svg': /toSVG\(\) returned \d+ characters, starting <svg/,
  'chart-backend': /chart\.backend: "canvas2d"/,
  'package-version': /VERSION: \S+/,
  'package-spec-error': /ChartSpecError at path setData\("no-such-series"\): unknown series id/,
  'package-is-supported': /isSupported\(\): true/,
  'package-init': /the engine is loaded/,
  'large-data-gpu': /@wasmchart\/gpu, backend: "(webgpu|webgl2)"/,
  'accessibility-name': /canvas aria-label: "Monthly sales"/,
};

for (const { file, route } of pages) {
  test(`${route}: no console errors, every live example renders`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors = watchErrors(page);
    await page.goto(`${BASE}${route}`);
    await expect(page.locator('.VPDoc, .VPHome').first()).toBeVisible();
    expect(await page.locator('body').innerText()).not.toContain('Code snippet path not found');

    const live = page.locator('[data-live-example]');
    const names = await live.evaluateAll((els) => els.map((e) => e.getAttribute('data-live-example')!));
    if (readFileSync(`${DIST}${file}`, 'utf8').includes('data-live-example')) expect(names.length).toBeGreaterThan(0);

    for (const name of names) {
      const example = page.locator(`[data-live-example="${name}"]`);
      await example.scrollIntoViewIfNeeded();
      // The chart handle (or the <wasm-chart> element) is stored on the container by the component.
      const handle = await example.evaluateHandle(
        (el) =>
          new Promise<unknown>((resolve, reject) => {
            const started = Date.now();
            const poll = () => {
              const found = (el as Marked).__wasmchartChart;
              if (found !== undefined) resolve(found);
              else if (Date.now() - started > 60_000) reject(new Error('no chart was mounted'));
              else setTimeout(poll, 50);
            };
            poll();
          }),
      );
      // X7: wait for the chart's first frame. For an element, `.chart` first.
      await handle.evaluate(async (found) => {
        const holder = found as { chart?: unknown };
        const chart = ('chart' in holder ? holder.chart : holder) as Record<symbol, { whenRendered(): Promise<void> }>;
        if (!chart) throw new Error('the element has no chart');
        await chart[Symbol.for('wasmchart.test')]!.whenRendered();
      });
      // An element screenshot, read the same way for 2D, WebGL2 and WebGPU canvases.
      expect(hasNonWhitePixel(await example.screenshot()), `${name}: the example is blank`).toBe(true);
      const box = example.locator('.live-example-box canvas');
      if (name !== 'chart-destroy') {
        expect(hasNonWhitePixel(await example.locator('.live-example-box').screenshot()), `${name}: the chart is blank`).toBe(true);
        await expect(box).toHaveCount(1);
      }
      const expected = PRINTS[name];
      if (expected) await expect(example.locator('output')).toHaveText(expected, { timeout: 30_000 });
    }
    expect(errors).toEqual([]);
  });
}

test('the destroy example removes its canvas and says so', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`${BASE}/handle-api`);
  const example = page.locator('[data-live-example="chart-destroy"]');
  await example.scrollIntoViewIfNeeded();
  await expect(example.locator('canvas')).toHaveCount(1, { timeout: 30_000 });
  await example.getByRole('button', { name: 'Destroy' }).click();
  await expect(example.locator('output')).toHaveText(/destroyed; 0 canvas elements left/);
  await expect(example.locator('canvas')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the first code sample of getting started imports from @wasmchart/canvas', async ({ page }) => {
  await page.goto(`${BASE}/getting-started`);
  const first = page.locator('.vp-doc div[class*="language-"]').first();
  await expect(first).toContainText("from '@wasmchart/canvas'");
  expect(await first.innerText()).not.toContain('@wasmchart/gpu');
});

test('the caveats are written down', async ({ page }) => {
  await page.goto(`${BASE}/caveats`);
  const text = await page.locator('.vp-doc').innerText();
  for (const needle of ['wasm-unsafe-eval', 'keeps its peak size', 'utc: true', 'safe to import on the server']) {
    expect(text, needle).toContain(needle);
  }
});

test('the warnings page lists every code of docs/warnings.md', async ({ page }) => {
  const codes = [...readFileSync(WARNINGS, 'utf8').matchAll(/^\| (W\d{3}) \|/gm)].map((m) => m[1]!);
  expect(codes.length).toBeGreaterThan(0);
  await page.goto(`${BASE}/warnings`);
  const text = await page.locator('.vp-doc').innerText();
  for (const code of codes) expect(text, code).toContain(code);
  expect(await page.locator('.warnings-table tbody tr').count()).toBe(codes.length);
});

test('the framework page shows the smoke apps, including the React 18 ref snippet', async ({ page }) => {
  await page.goto(`${BASE}/frameworks`);
  const text = await page.locator('.vp-doc').innerText();
  for (const needle of ['WasmChartReact18', 'CUSTOM_ELEMENTS_SCHEMA', 'shallowRef', '$state.raw', 'onMount']) {
    expect(text, needle).toContain(needle);
  }
});

test('the spec reference lists the fields with their defaults', async ({ page }) => {
  await page.goto(`${BASE}/spec-reference`);
  const text = await page.locator('.vp-doc').innerText();
  for (const needle of ['LineSpec', 'HistogramSpec', 'curve?', 'tooltip?', 'normalize?', "'linear'"]) {
    expect(text, needle).toContain(needle);
  }
});
