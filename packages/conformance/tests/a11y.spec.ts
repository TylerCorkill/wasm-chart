import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Accessible names (WART-41, P21) and axe through the public API of each package, on the
// test page `tests/pages/a11y.html` served by the X15 fixture server. Run `pnpm build:wasm:test`
// first. FIXTURE_PAGE points the spec at another fixture server (its root URL).
const ORIGIN = (process.env.FIXTURE_PAGE ?? 'http://localhost:4174/').replace(/\/$/, '');
const PAGE = `${ORIGIN}/packages/conformance/tests/pages/a11y.html`;
const CANVAS = '#chart canvas';

type Pkg = 'canvas' | 'gpu';
const PACKAGES: Pkg[] = ['canvas', 'gpu'];

interface TestChart {
  update(partial: object): void;
}
declare global {
  interface Window {
    a11yPage: { ready: Promise<void>; chart: TestChart };
  }
}

async function open(page: Page, pkg: Pkg, chart: 'line' | 'histogram'): Promise<void> {
  await page.goto(`${PAGE}?chart=${chart}&pkg=${pkg}`);
  await page.waitForFunction(() => 'a11yPage' in window);
  await page.evaluate(() => window.a11yPage.ready);
}

async function label(page: Page): Promise<string | null> {
  return page.locator(CANVAS).getAttribute('aria-label');
}

async function update(page: Page, partial: object): Promise<void> {
  await page.evaluate((p) => window.a11yPage.chart.update(p), partial);
}

for (const pkg of PACKAGES) {
  test.describe(pkg, () => {
    test('title is the name', async ({ page }) => {
      await open(page, pkg, 'line');
      await expect(page.locator(CANVAS)).toHaveAttribute('role', 'img');
      expect(await label(page)).toBe('p95 latency');
    });

    test('ariaLabel wins over the title', async ({ page }) => {
      await open(page, pkg, 'line');
      await update(page, { ariaLabel: 'Latency by service' });
      expect(await label(page)).toBe('Latency by service');
    });

    test('update recomputes the name', async ({ page }) => {
      await open(page, pkg, 'line');
      await update(page, { title: 'New' });
      expect(await label(page)).toBe('New');
      await update(page, { ariaLabel: '  ' });
      expect(await label(page)).toBe('New');
      await update(page, { title: undefined });
      expect(await label(page)).toBe('Line chart');
    });

    test('untitled charts use the generated name', async ({ page }) => {
      await open(page, pkg, 'histogram');
      expect(await label(page)).toBe('Histogram');
    });

    test('a type change labels the new canvas', async ({ page }) => {
      await open(page, pkg, 'line');
      await update(page, { title: undefined });
      await update(page, { type: 'histogram', data: { values: [1, 2, 3, 4, 5, 6] } });
      await expect(page.locator(CANVAS)).toHaveCount(1);
      await expect(page.locator(CANVAS)).toHaveAttribute('role', 'img');
      expect(await label(page)).toBe('Histogram');
    });

    for (const chart of ['line', 'histogram'] as const) {
      for (const tooltip of [false, true]) {
        test(`axe: ${chart}, tooltip ${tooltip ? 'shown' : 'hidden'}`, async ({ page }) => {
          await open(page, pkg, chart);
          if (tooltip) {
            const box = (await page.locator(CANVAS).boundingBox())!;
            await page.mouse.move(box.x + box.width / 2 - 20, box.y + box.height / 2);
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await expect(page.locator('.wasmchart-tooltip')).toBeVisible();
          }
          const results = await new AxeBuilder({ page })
            .include('#chart')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(results.violations).toEqual([]);
        });
      }
    }
  });
}
