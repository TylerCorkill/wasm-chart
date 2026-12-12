import { expect, test } from '@playwright/test';
import { expectDrawn, watchWasm } from './draw-check';

// The plain fixtures built by global-setup.ts (esbuild-latest, canvas package, the plugin) and served
// by the port-4177 `webServer` of the root config, which serves `tests/fixtures/`.
const ORIGIN = 'http://localhost:4177';

test.describe('esbuild plugin: plain fixtures', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-webgl2', 'runs in chromium-webgl2 only');
  });

  for (const name of ['line-only', 'histogram-only', 'auto']) {
    test(`${name} draws its chart from the trimmed wasm`, async ({ page }) => {
      const wasm = watchWasm(page);
      await page.goto(`${ORIGIN}/${name}/dist-pw/index.html`);
      await expectDrawn(page);
      expect(wasm).toHaveLength(1);
      expect(wasm[0]).toMatch(new RegExp(`^/${name}/dist-pw/canvas-[0-9a-f]{8}\\.wasm$`));
    });
  }
});
