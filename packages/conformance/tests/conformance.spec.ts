import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { loadCases, repoRoot, sceneJson, snapshotPath, toleranceOf, type Case } from './load-cases';

// Conformance (WART-27): every case is drawn by each package (`canvas`: Canvas2D; `gpu`:
// `backend: 'auto'`, so WebGPU in chromium-webgpu, WebGL2 in chromium-webgl2) and compared with the
// committed SVG snapshot. Text is left out of both (labels are DOM, WART-23). Run
// `pnpm build:wasm:test` first, or `pnpm --filter wasmchart-conformance test`.
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const ROOT = repoRoot();
const RESULTS = join(ROOT, 'packages/conformance/test-results');
const PACKAGES = ['canvas', 'gpu'] as const;
type Pkg = (typeof PACKAGES)[number];

interface Glue {
  default: (init: { module_or_path: string }) => Promise<unknown>;
  set_gpu_backend_pref?: (pref: string) => void;
  fixture_render_scene: (canvas: HTMLCanvasElement, json: string, w: number, h: number, dpr: number) => Promise<void>;
  fixture_backend: () => string;
  fixture_gpu_read_pixels?: (canvas: HTMLCanvasElement) => Promise<{ width: number; height: number; data: Uint8Array }>;
}
declare global {
  interface Window {
    conformanceGlue: Glue;
  }
}

/** Opens a fresh page and loads `<pkg>.test.js` (X15). */
async function open(page: Page, pkg: Pkg): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
  await page.evaluate(async (pkg) => {
    const glue = (await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`)) as Glue;
    await glue.default({ module_or_path: `/packages/conformance/wasm/${pkg}.test.wasm` });
    glue.set_gpu_backend_pref?.('auto');
    window.conformanceGlue = glue;
  }, pkg);
}

/** Whether the browser has a WebGPU adapter at all. */
function hasAdapter(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return !!gpu && (await gpu.requestAdapter().catch(() => null)) !== null;
  });
}

/**
 * Renders the scene on a new `<canvas>` and shows the snapshot as an `<img>` of the same CSS size,
 * both at the top-left of a white page, and waits until both are painted. Returns the backend.
 */
async function draw(page: Page, c: Case, json: string, svgUrl: string): Promise<string> {
  return page.evaluate(
    async ({ w, h, json, svgUrl }) => {
      document.getElementById('chart')?.remove();
      document.body.style.cssText = 'margin:0;background:#fff';
      const canvas = document.createElement('canvas');
      canvas.id = 'actual';
      canvas.style.cssText = `display:block;width:${w}px;height:${h}px`;
      const img = document.createElement('img');
      img.id = 'expected';
      img.style.cssText = `display:block;width:${w}px;height:${h}px`;
      document.body.append(canvas, img);
      const glue = window.conformanceGlue;
      await glue.fixture_render_scene(canvas, json, w, h, window.devicePixelRatio);
      img.src = svgUrl;
      await img.decode();
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      return glue.fixture_backend();
    },
    { w: c.width, h: c.height, json, svgUrl },
  );
}

/** The canvas pixels of a WebGPU frame, copied out by the GPU (its canvas can read blank). */
async function readWebGpuFrame(page: Page): Promise<{ png: Buffer } | { unreadable: string }> {
  const frame = await page.evaluate(async () => {
    const canvas = document.getElementById('actual') as HTMLCanvasElement;
    try {
      const { width, height, data } = await window.conformanceGlue.fixture_gpu_read_pixels!(canvas);
      let bin = '';
      for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
      return { width, height, b64: btoa(bin) };
    } catch (e) {
      return { unreadable: String(e) };
    }
  });
  if ('unreadable' in frame) return frame;
  const png = new PNG({ width: frame.width, height: frame.height });
  Buffer.from(frame.b64, 'base64').copy(png.data);
  return { png: PNG.sync.write(png) };
}

function save(dir: string, files: Record<string, Buffer>): void {
  mkdirSync(dir, { recursive: true });
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), data);
}

for (const c of loadCases()) {
  for (const dpr of c.dpr) {
    test.describe(`${c.name} @${dpr}x`, () => {
      test.use({ deviceScaleFactor: dpr, viewport: { width: c.width + 40, height: c.height + 40 } });

      for (const pkg of PACKAGES) {
        test(`${pkg}`, async ({ page }, testInfo) => {
          const project = testInfo.project.name;
          const snapshot = join(ROOT, snapshotPath(c));
          if (!existsSync(snapshot)) {
            throw new Error(
              `Missing snapshot ${snapshotPath(c)}. Run \`cargo test -p wasmchart-render --features testing\` ` +
                'and then `cargo insta review` (or `cargo insta accept`), and commit the .snap and .snap.svg files.',
            );
          }
          page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));

          await open(page, pkg);
          const adapter = pkg === 'gpu' && project === 'chromium-webgpu' ? await hasAdapter(page) : null;
          if (adapter === false) {
            testInfo.annotations.push({ type: 'backend', description: 'webgl2' });
            test.skip(true, 'No WebGPU adapter on this runner; tracked by WART-51 (https://linear.app/theboiler/issue/WART-51)');
            return;
          }

          const backend = await draw(page, c, sceneJson(c, ROOT), `/${snapshotPath(c)}`);
          testInfo.annotations.push({ type: 'backend', description: backend });
          if (adapter && backend === 'webgl2') {
            throw new Error('chromium-webgpu has a WebGPU adapter but the gpu package fell back to WebGL2');
          }

          let actual: Buffer;
          if (backend === 'webgpu') {
            const frame = await readWebGpuFrame(page);
            if ('unreadable' in frame) {
              // The GitHub runner's software WebGPU stack loses the device when the frame is mapped,
              // and its canvas reads blank, so the WebGL2 lane gates the GPU pixels there.
              test.skip(true, `WebGPU frame readback unavailable on this runner: ${frame.unreadable}`);
              return;
            }
            actual = frame.png;
          } else {
            actual = await page.locator('#actual').screenshot();
          }
          const expected = await page.locator('#expected').screenshot();

          const a = PNG.sync.read(actual);
          const e = PNG.sync.read(expected);
          const want = [Math.round(c.width * dpr), Math.round(c.height * dpr)];
          expect([a.width, a.height], `actual is ${a.width}x${a.height}, want ${want.join('x')}`).toEqual(want);
          expect([e.width, e.height], `expected is ${e.width}x${e.height}, want ${want.join('x')}`).toEqual(want);

          const multiplier = Number(testInfo.project.metadata?.toleranceMultiplier ?? 1);
          const { threshold, maxDiffRatio } = toleranceOf(c, multiplier);
          const diff = new PNG({ width: a.width, height: a.height });
          const mismatched = pixelmatch(a.data, e.data, diff.data, a.width, a.height, { threshold, includeAA: false });
          const ratio = mismatched / (a.width * a.height);
          testInfo.annotations.push({
            type: 'mismatch',
            description: `${mismatched} px, ${((ratio / maxDiffRatio) * 100).toFixed(0)}% of the budget`,
          });
          if (ratio > maxDiffRatio) {
            const dir = join(RESULTS, c.name, `${project}-${pkg}@${dpr}`);
            save(dir, { 'actual.png': actual, 'expected.png': expected, 'diff.png': PNG.sync.write(diff) });
            throw new Error(
              `${c.name} (${pkg}, ${backend}, @${dpr}x): ${mismatched} of ${a.width * a.height} pixels differ ` +
                `(${(ratio * 100).toFixed(3)}%, allowed ${(maxDiffRatio * 100).toFixed(3)}%, threshold ${threshold}). ` +
                `Images in ${dir}`,
            );
          }
        });
      }
    });
  }
}
