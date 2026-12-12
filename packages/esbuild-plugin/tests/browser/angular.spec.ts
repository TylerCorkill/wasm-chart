import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { expectDrawn, watchWasm } from './draw-check';

// The production `ng build` output of each Angular fixture, built by tests/angular/run.mjs with
// `--base-href /angular-<major>-line-only/dist/app/browser/` and served by the port-4178 `webServer`
// of the root config (enabled by WASMCHART_ANGULAR=1), which serves `tests/fixtures/`.
const ORIGIN = 'http://localhost:4178';
const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const assertExports = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'trim', 'bin', 'assert-exports.mjs');

test.describe('esbuild plugin: Angular', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(process.env.WASMCHART_ANGULAR !== '1', 'needs the ng builds of `pnpm --filter @wasmchart/esbuild-plugin test:angular`');
    test.skip(testInfo.project.name !== 'chromium-webgl2', 'runs in chromium-webgl2 only');
  });

  for (const major of ['21', '22']) {
    const app = `angular-${major}-line-only`;
    test(`${app}: ships one trimmed wasm and draws the line chart`, async ({ page }) => {
      const dist = join(fixtures, app, 'dist', 'app', 'browser');
      const wasm = readdirSync(dist).filter((f) => /^(canvas|gpu)-.*\.wasm$/.test(f));
      expect(wasm).toHaveLength(1);
      expect(wasm[0]).toMatch(/^canvas-[0-9a-f]{8}\.wasm$/);
      const res = spawnSync(process.execPath, [assertExports, join(dist, wasm[0]!), '--present', 'line_build', '--absent', 'histogram_build'], { encoding: 'utf8' });
      expect(res.stderr).toBe('');
      expect(res.status).toBe(0);

      const served = watchWasm(page);
      await page.goto(`${ORIGIN}/${app}/dist/app/browser/`);
      await expectDrawn(page);
      expect(served).toEqual([`/${app}/dist/app/browser/${wasm[0]}`]);
    });
  }
});
