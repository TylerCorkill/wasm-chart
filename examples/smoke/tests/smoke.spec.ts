// The smoke spec (WART-48): one test over one built smoke app, driven by `scripts/smoke/run.mjs`
// through environment variables. Without SMOKE_URL nothing is registered, so ordinary
// `pnpm test:browser` runs find nothing to run here. Contract: examples/smoke/README.md.
import { expect, test, type Page, type Response } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.env.SMOKE_URL;
const app = process.env.SMOKE_APP ?? '';
const pkg = process.env.SMOKE_PKG === 'gpu' ? 'gpu' : 'canvas';
const charts = process.env.SMOKE_CHARTS === 'line' ? 'line' : 'both';
const trim = process.env.SMOKE_TRIM === 'on' ? 'on' : 'off';
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WINDOW_MS = 5_000;
/** The WART-49 framework apps: they also get the hover, update and toggle checks. */
const FRAMEWORK_APPS = ['react19', 'react18', 'vue', 'svelte', 'svelte-prev', 'angular', 'angular-prev'];

/** True when the PNG has a pixel that is not `#ffffff`. Runs in the page. */
async function hasNonWhitePixel(page: Page, png: Buffer): Promise<boolean> {
  return page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const bmp = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    const { data } = ctx.getImageData(0, 0, bmp.width, bmp.height);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) return true;
    }
    return false;
  }, png.toString('base64'));
}

/** The first series colour (WART-31); the series path is the `fill="none"` path stroked with it. */
const SERIES_COLOUR = '#0072B2';

/** The `[x, y]` of the `index`th vertex of the series path in a `toSVG()` string, in CSS px from the canvas's top-left. */
function vertexOf(svg: string, index: number): [number, number] {
  for (const m of svg.matchAll(/<path\b[^>]*>/g)) {
    const tag = m[0];
    const attr = (name: string): string | undefined => new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(tag)?.[1];
    if (attr('fill') !== 'none' || attr('stroke')?.toLowerCase() !== SERIES_COLOUR.toLowerCase()) continue;
    const pairs = [...(attr('d') ?? '').matchAll(/(-?\d+(?:\.\d+)?(?:e[-+]?\d+)?)[ ,]+(-?\d+(?:\.\d+)?(?:e[-+]?\d+)?)/gi)];
    if (pairs.length <= index) throw new Error(`the series path has ${pairs.length} vertices, wanted index ${index}`);
    return [Number(pairs[index][1]), Number(pairs[index][2])];
  }
  throw new Error('no fill="none" path stroked with the first series colour in toSVG()');
}

/** WART-49 checks 2-4: hover, a spec update through framework state, and removing and re-adding the line element. */
async function frameworkChecks(page: Page): Promise<void> {
  const line = page.locator('#line');
  const canvas = line.locator('canvas');
  const hover = page.locator('#last-hover');
  await expect(hover).toHaveText('-');

  // Check 2: hover the 6th vertex; the framework's listener shows the original row, 5.
  const svg = await page.evaluate(() => (document.querySelector('#line') as unknown as { chart: { toSVG(): string } }).chart.toSVG());
  const [x, y] = vertexOf(svg, 5);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + x, box.y + y);
  await expect(hover).toHaveText('5');

  // Check 3: a spec change through framework state relabels the canvas (P21).
  await page.locator('#update-title').click();
  await expect(canvas).toHaveAttribute('aria-label', 'Updated');

  // Check 4: remove the line element (no error), add it back: a new chart that draws.
  await page.locator('#toggle').click();
  await expect(line).toHaveCount(0);
  await page.locator('#toggle').click();
  await expect(line.locator('canvas')).toHaveCount(1);
  await expect
    .poll(async () => hasNonWhitePixel(page, await line.locator('canvas').screenshot()), {
      timeout: WINDOW_MS,
      message: 'the re-added line chart stayed white',
    })
    .toBe(true);
}

if (url !== undefined && url !== '') {
  test(`smoke: ${app} (${pkg}, ${charts} charts, trim ${trim})`, async ({ page }, testInfo) => {
    const problems: string[] = [];
    const wasm: Response[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') problems.push(`console error: ${m.text()}`);
    });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('requestfailed', (r) => problems.push(`request failed: ${r.url()} (${r.failure()?.errorText ?? 'unknown'})`));
    page.on('response', (r) => {
      if (r.status() >= 400) problems.push(`response ${r.status()}: ${r.url()}`);
      if ((r.headers()['content-type'] ?? '').includes('application/wasm')) wasm.push(r);
    });

    await page.goto(url);

    // Check 2: the right number of canvases, each with a non-white pixel within 5 s.
    const expected = charts === 'line' ? 1 : 2;
    const canvases = page.locator('canvas');
    await expect(canvases).toHaveCount(expected, { timeout: WINDOW_MS });
    for (let i = 0; i < expected; i++) {
      await expect
        .poll(async () => hasNonWhitePixel(page, await canvases.nth(i).screenshot()), {
          timeout: WINDOW_MS,
          message: `canvas ${i} stayed white`,
        })
        .toBe(true);
    }

    // Check 3: every chart handle is defined and has a backend.
    const backends = (): Promise<(string | null)[]> =>
      page.evaluate(() => {
        const w = window as unknown as { __charts?: { backend?: unknown }[] };
        const list = w.__charts ?? [...document.querySelectorAll('wasm-chart')].map((e) => (e as unknown as { chart: { backend?: unknown } | null }).chart);
        return list.map((c) => (c !== undefined && c !== null && typeof c.backend === 'string' ? c.backend : null));
      });
    await expect
      .poll(async () => (await backends()).length === expected && (await backends()).every((b) => b !== null), {
        timeout: WINDOW_MS,
        message: 'every chart handle is defined and has a backend',
      })
      .toBe(true);
    const found = await backends();
    for (const backend of found) {
      if (pkg === 'canvas') expect(backend).toBe('canvas2d');
      else expect(['webgpu', 'webgl2']).toContain(backend);
      testInfo.annotations.push({ type: 'backend', description: backend as string });
    }

    // Check 4: exactly one application/wasm response, with the exports the trim switch and charts imply.
    expect(wasm, `application/wasm responses: ${wasm.map((r) => r.url()).join(', ') || 'none'}`).toHaveLength(1);
    const file = testInfo.outputPath('served.wasm');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, await wasm[0].body());
    const flags =
      trim === 'on' && app !== 'html-cdn'
        ? charts === 'line'
          ? ['--present', 'line_build', '--absent', 'histogram_build']
          : ['--present', 'line_build,histogram_build']
        : ['--present', 'line_build,histogram_build'];
    const assert = spawnSync('node', [join(repoRoot, 'packages', 'trim', 'bin', 'assert-exports.mjs'), file, ...flags], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(assert.status, `assert-exports ${flags.join(' ')}: ${assert.stderr}${assert.stdout}`).toBe(0);

    if (FRAMEWORK_APPS.includes(app)) await frameworkChecks(page);

    // Check 1, evaluated last so a late error still counts.
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
