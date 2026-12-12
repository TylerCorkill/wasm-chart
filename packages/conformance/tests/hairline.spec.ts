import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { loadCases, repoRoot, sceneJson } from './load-cases';

// Hairlines (WART-25): the `hairline-axes` case drawn by the gpu package must put every snapped
// 1 px line on exactly `dpr` device rows (or columns) in the exact stroke colour, with nothing
// bleeding into the pixels next to it. Unlike the conformance comparison this is exact, so it is
// the real check of the snapping and of MSAA on pixel-aligned edges.
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const ROOT = repoRoot();

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}
interface Pt {
  x: number;
  y: number;
}
interface LineMark {
  kind: 'line';
  a: Pt;
  b: Pt;
  stroke: { color: Rgba; width: number };
}
interface Glue {
  default: (init: { module_or_path: string }) => Promise<unknown>;
  set_gpu_backend_pref: (pref: string) => void;
  fixture_render_scene: (canvas: HTMLCanvasElement, json: string, w: number, h: number, dpr: number) => Promise<void>;
  fixture_backend: () => string;
  fixture_gpu_read_pixels: (canvas: HTMLCanvasElement) => Promise<{ width: number; height: number; data: Uint8Array }>;
}
declare global {
  interface Window {
    hairlineGlue: Glue;
  }
}

const hairline = loadCases().find((c) => c.name === 'hairline-axes')!;
const scene = JSON.parse(sceneJson(hairline, ROOT)) as { size: { w: number; h: number }; background: Rgba; marks: LineMark[] };

async function open(page: Page): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
  await page.evaluate(async () => {
    const glue = (await import(/* @vite-ignore */ '/packages/conformance/wasm/gpu.test.js')) as Glue;
    await glue.default({ module_or_path: '/packages/conformance/wasm/gpu.test.wasm' });
    glue.set_gpu_backend_pref('auto');
    window.hairlineGlue = glue;
  });
}

function hasAdapter(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return !!gpu && (await gpu.requestAdapter().catch(() => null)) !== null;
  });
}

/** The device rows (horizontal line) or columns (vertical line) a snapped 1 px line must cover. */
function band(centre: number, dpr: number): [number, number] {
  const rows = Math.max(1, Math.round(dpr));
  const d = centre * dpr;
  const top = rows % 2 === 1 ? Math.floor(d) - (rows - 1) / 2 : Math.round(d) - rows / 2;
  return [top, top + rows];
}

interface Band {
  x: [number, number];
  y: [number, number];
  color: Rgba;
}

function bands(dpr: number): Band[] {
  return scene.marks.map((m) => {
    const horizontal = m.a.y === m.b.y;
    const along = (a: number, b: number): [number, number] => [Math.round(Math.min(a, b) * dpr), Math.round(Math.max(a, b) * dpr)];
    return horizontal
      ? { x: along(m.a.x, m.b.x), y: band(m.a.y, dpr), color: m.stroke.color }
      : { x: band(m.a.x, dpr), y: along(m.a.y, m.b.y), color: m.stroke.color };
  });
}

const inside = (b: Band, x: number, y: number) => x >= b.x[0] && x < b.x[1] && y >= b.y[0] && y < b.y[1];

for (const dpr of [1, 2]) {
  test.describe(`hairline-axes @${dpr}x`, () => {
    test.use({ deviceScaleFactor: dpr, viewport: { width: scene.size.w + 40, height: scene.size.h + 40 } });

    test('every snapped line covers exactly dpr device rows or columns in its exact colour', async ({ page }, testInfo) => {
      await open(page);
      if (testInfo.project.name === 'chromium-webgpu' && !(await hasAdapter(page))) {
        test.skip(true, 'No WebGPU adapter on this runner; tracked by WART-51 (https://linear.app/theboiler/issue/WART-51)');
        return;
      }
      const backend = await page.evaluate(
        async ({ json, w, h }) => {
          document.body.style.cssText = 'margin:0;background:#fff';
          const canvas = document.createElement('canvas');
          canvas.id = 'hairlines';
          canvas.style.cssText = `display:block;width:${w}px;height:${h}px`;
          document.body.append(canvas);
          await window.hairlineGlue.fixture_render_scene(canvas, json, w, h, window.devicePixelRatio);
          await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
          return window.hairlineGlue.fixture_backend();
        },
        { json: JSON.stringify(scene), w: scene.size.w, h: scene.size.h },
      );
      testInfo.annotations.push({ type: 'backend', description: backend });

      let png: PNG;
      if (backend === 'webgpu') {
        // A software WebGPU canvas can read blank to a screenshot; the frame is copied out by the GPU.
        const frame = await page.evaluate(async () => {
          const canvas = document.getElementById('hairlines') as HTMLCanvasElement;
          try {
            const { width, height, data } = await window.hairlineGlue.fixture_gpu_read_pixels(canvas);
            let bin = '';
            for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
            return { width, height, b64: btoa(bin) };
          } catch (e) {
            return { unreadable: String(e) };
          }
        });
        if ('unreadable' in frame) {
          test.skip(true, `WebGPU frame readback unavailable on this runner: ${frame.unreadable}`);
          return;
        }
        png = new PNG({ width: frame.width, height: frame.height });
        Buffer.from(frame.b64, 'base64').copy(png.data);
      } else {
        png = PNG.sync.read(await page.locator('#hairlines').screenshot());
      }
      expect([png.width, png.height]).toEqual([Math.round(scene.size.w * dpr), Math.round(scene.size.h * dpr)]);

      const all = bands(dpr);
      const bg = scene.background;
      let checked = 0;
      const wrong: string[] = [];
      for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
          const hits = all.filter((b) => inside(b, x, y));
          // Where two lines cross, either colour may be on top; the pixel is not checked.
          if (hits.length > 1) continue;
          const want = hits.length === 1 ? hits[0].color : bg;
          const i = (y * png.width + x) * 4;
          const got = [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]];
          checked++;
          if (got[0] !== want.r || got[1] !== want.g || got[2] !== want.b || got[3] !== want.a) {
            if (wrong.length < 8) wrong.push(`(${x}, ${y}): got ${got}, want ${[want.r, want.g, want.b, want.a]}`);
          }
        }
      }
      expect(checked).toBeGreaterThan(png.width * png.height * 0.9);
      expect(wrong, 'pixels that are not exactly the line colour inside a band or the background outside').toEqual([]);
    });
  });
}
