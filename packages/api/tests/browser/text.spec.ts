import { expect, test, type Page } from '@playwright/test';

// Raw `fixture_text_width` / `text_measure_invalidate` exports of the test glue on the shared
// fixture page (X15), compared with the width of a DOM span. `firefox` and `webkit` are
// non-gating until WART-51 (X13).
const PAGE = 'http://localhost:4174/';
const FONT_URL = '/packages/api/tests/fixtures/fonts/WcTest-Regular.woff2';

const P7 = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const FONTS = [
  { family: P7, size: 12, weight: 400, italic: false },
  { family: P7, size: 14, weight: 600, italic: false },
  { family: 'serif', size: 16, weight: 700, italic: false },
  { family: 'monospace', size: 11, weight: 400, italic: true },
];
const STRINGS = ['0', '123456789', '1,000,000', '−12.5', 'Response time (ms)', 'Jan 2026', 'Ångström café', '数据图表', 'W', ''];

async function openPage(page: Page): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
}

for (const pkg of ['canvas', 'gpu'] as const) {
  test.describe(`@wasmchart/${pkg} text measuring`, () => {
    test('widths are within 1 px of a DOM span', async ({ page }) => {
      await openPage(page);
      const rows = await page.evaluate(
        async ({ pkg, fonts, strings }) => {
          const glue = await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`);
          await glue.default({ module_or_path: `/packages/conformance/wasm/${pkg}.test.wasm` });
          const out: { font: string; text: string; wasm: number; dom: number }[] = [];
          for (const f of fonts) {
            const css = `${f.italic ? 'italic ' : ''}${f.weight} ${f.size}px ${f.family}`;
            for (const text of strings) {
              const span = document.createElement('span');
              span.style.font = css;
              span.style.whiteSpace = 'pre';
              span.style.position = 'absolute';
              span.textContent = text;
              document.body.append(span);
              const dom = span.getBoundingClientRect().width;
              span.remove();
              const wasm: number = glue.fixture_text_width(f.family, f.size, f.weight, f.italic, text);
              out.push({ font: css, text, wasm, dom });
            }
          }
          return out;
        },
        { pkg, fonts: FONTS, strings: STRINGS },
      );
      expect(rows).toHaveLength(FONTS.length * STRINGS.length);
      for (const r of rows) {
        expect(Math.abs(r.wasm - r.dom), `${r.font} | ${JSON.stringify(r.text)}: wasm ${r.wasm}, dom ${r.dom}`).toBeLessThanOrEqual(1);
      }
      // The check is not vacuous.
      expect(rows.some((r) => r.text === 'W' && r.wasm > 5)).toBe(true);
      expect(rows.filter((r) => r.text === '').every((r) => r.wasm === 0)).toBe(true);
    });

    test('a late-loading font fires onFontsChanged once and changes the width', async ({ page }) => {
      await openPage(page);
      const res = await page.evaluate(
        async ({ pkg, fontUrl }) => {
          const glue = await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`);
          await glue.default({ module_or_path: `/packages/conformance/wasm/${pkg}.test.wasm` });
          const { onFontsChanged } = await import(/* @vite-ignore */ '/packages/api/src/text/fonts.ts');

          const measure = (): number => glue.fixture_text_width('WcTest', 16, 400, false, 'Hello 123');
          const widthBefore = measure();

          let calls = 0;
          const off = onFontsChanged(() => {
            // The raw glue is not in the loader's registry, so drop its cache here.
            glue.text_measure_invalidate();
            calls += 1;
          });
          const face = new FontFace('WcTest', `url(${fontUrl})`);
          document.fonts.add(face);
          await face.load();
          await document.fonts.ready;
          // Give a (wrongly) repeated event the chance to arrive.
          await new Promise((r) => setTimeout(r, 300));
          const widthAfter = measure();
          off();
          return { widthBefore, widthAfter, calls };
        },
        { pkg, fontUrl: FONT_URL },
      );
      expect(res.calls).toBe(1);
      expect(res.widthAfter).not.toBe(res.widthBefore);
    });
  });
}
