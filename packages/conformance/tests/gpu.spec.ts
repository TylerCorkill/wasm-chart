import { expect, test, type Page } from '@playwright/test';

// GPU renderer (WART-24), package `gpu` with backend preference 'auto' (so the backend follows the
// Playwright project, T1), through `fixture_render_gpu` of gpu.test.wasm on the X15 fixture page.
// Run `pnpm build:wasm:test` first.
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const AXIS = '#8c959f';
const GRID = '#e6e8eb';
const WHITE = [255, 255, 255, 255];

interface Pt {
  x: number;
  y: number;
}
interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}
interface Mark {
  kind: string;
  a?: Pt;
  b?: Pt;
  at?: Pt;
  stroke?: { color: Rgba; width: number } | null;
  style?: { fill: Rgba; stroke: unknown };
}
interface Scene {
  size: { w: number; h: number };
  background: Rgba;
  marks: Mark[];
}
interface Stats {
  drawCalls: number;
  instances: number;
  backend: 'webgpu' | 'webgl2';
}

const hex = (c: Rgba) => `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const hexToRgba = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(255);
const rgba = (c: Rgba) => [c.r, c.g, c.b, c.a];

type Glue = {
  fixture_render_gpu: (canvas: HTMLCanvasElement, json: string, w: number, h: number, dpr: number) => Promise<void>;
  fixture_gpu_stats: () => Stats | null;
  fixture_gpu_read_pixels: (canvas: HTMLCanvasElement) => Promise<{ width: number; height: number; data: Uint8Array }>;
  set_gpu_backend_pref: (pref: string) => void;
  fixture_gpu_destroy_device: () => boolean;
  fixture_gpu_lost: () => string | null;
};

/** Opens a fresh fixture page and loads gpu.test.wasm. `pref` is stored before anything renders. */
async function open(page: Page, pref?: string): Promise<void> {
  page.on('console', (m) => m.type() === 'error' && console.log(`[console.error] ${m.text()}`));
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
  await page.evaluate(async (pref) => {
    const glue = await import(/* @vite-ignore */ '/packages/conformance/wasm/gpu.test.js');
    await glue.default({ module_or_path: '/packages/conformance/wasm/gpu.test.wasm' });
    if (pref) glue.set_gpu_backend_pref(pref);
    (window as unknown as { glue: typeof glue }).glue = glue;
  }, pref);
}

async function fixture(page: Page, name: string): Promise<{ json: string; scene: Scene }> {
  const json = await page.evaluate(async (name) => (await fetch(`/tests/fixtures/${name}.scene.json`)).text(), name);
  return { json, scene: JSON.parse(json) as Scene };
}

/**
 * Renders `json` onto a new canvas `#c` of `w` x `h` CSS px at the page's DPR.
 *
 * The CI runner's software WebGPU stack destroys the device a moment (13 to 300 ms, shown with plain
 * JS and no wasm) after the first GPU work of a page. The renderer then rejects with "the gpu device
 * was lost" and the next new canvas gets a new device, so a render that hits the loss is repeated on
 * a fresh canvas. The assertions are unchanged: a draw count or pixel is never taken from a failed
 * render.
 */
async function render(page: Page, json: string, w = 640, h = 400): Promise<{ backing: number[]; stats: Stats }> {
  return page.evaluate(
    async ({ json, w, h }) => {
      const glue = (window as unknown as { glue: Glue }).glue;
      for (let attempt = 1; ; attempt++) {
        const canvas = document.createElement('canvas');
        canvas.id = 'c';
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        document.body.append(canvas);
        try {
          await glue.fixture_render_gpu(canvas, json, w, h, window.devicePixelRatio);
        } catch (e) {
          canvas.remove();
          if (attempt >= 5 || !String((e as Error).message).includes('the gpu device was lost')) throw e;
          continue;
        }
        return { backing: [canvas.width, canvas.height], stats: glue.fixture_gpu_stats()! };
      }
    },
    { json, w, h },
  );
}

/**
 * Puts the pixels of `#c` into a 2D canvas `#read`. A WebGPU canvas is not readable from the page on
 * every runner (the CI runner composites in software and shows it blank, to `drawImage` and to
 * screenshots alike), so its frame is copied out by the GPU (`fixture_gpu_read_pixels`). WebGL2
 * canvases are read through an element screenshot, decoded without colour conversion.
 */
async function snapshot(page: Page): Promise<void> {
  const backend = await page.evaluate(() => (window as unknown as { glue: Glue }).glue.fixture_gpu_stats()!.backend);
  if (backend === 'webgpu') {
    const size = await page.evaluate(async () => {
      const glue = (window as unknown as { glue: Glue }).glue;
      const c = document.getElementById('c') as HTMLCanvasElement;
      let frame;
      try {
        frame = await glue.fixture_gpu_read_pixels(c);
      } catch (e) {
        return { unreadable: String(e) };
      }
      const { width, height, data } = frame;
      const read = document.createElement('canvas');
      read.id = 'read';
      read.width = width;
      read.height = height;
      read.style.display = 'none';
      document.body.append(read);
      read.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
      return { shot: [width, height], backing: [c.width, c.height] };
    });
    if ('unreadable' in size) {
      // The GitHub runner's software WebGPU stack loses the device when the frame is mapped for
      // reading, so pixel checks cannot run there; the WebGL2 lane gates them (see the PR notes).
      test.skip(true, `WebGPU frame readback unavailable on this runner: ${size.unreadable}`);
      return;
    }
    expect(size.shot).toEqual(size.backing);
    return;
  }
  const png = await page.locator('#c').screenshot();
  const size = await page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const img = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
    const read = document.createElement('canvas');
    read.id = 'read';
    read.width = img.width;
    read.height = img.height;
    read.getContext('2d')!.drawImage(img, 0, 0);
    read.style.display = 'none';
    document.body.append(read);
    const c = document.getElementById('c') as HTMLCanvasElement;
    return { shot: [img.width, img.height], backing: [c.width, c.height] };
  }, png.toString('base64'));
  expect(size.shot).toEqual(size.backing);
}

async function pixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    ({ x, y }) => {
      const c = document.getElementById('read') as HTMLCanvasElement;
      return [...c.getContext('2d')!.getImageData(x, y, 1, 1).data];
    },
    { x, y },
  );
}

async function column(page: Page, x: number): Promise<number[][]> {
  return page.evaluate((x) => {
    const c = document.getElementById('read') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(x, 0, 1, c.height).data;
    const out: number[][] = [];
    for (let i = 0; i < d.length; i += 4) out.push([d[i], d[i + 1], d[i + 2], d[i + 3]]);
    return out;
  }, x);
}

/** Same-kind runs the renderer should draw: text skipped, Path and Line share the segment pipeline. */
function runKinds(scene: Scene): string[] {
  const pipeline = (m: Mark) => (m.kind === 'path' || m.kind === 'line' ? 'segment' : m.kind);
  const out: string[] = [];
  for (const m of scene.marks) {
    if (m.kind === 'text') continue;
    const k = pipeline(m);
    if (k !== out[out.length - 1]) out.push(k);
  }
  return out;
}

function runs(scene: Scene): number {
  return runKinds(scene).length;
}

/** Draw-call bound (WART-25): two per run of Path and Line marks (segments, then joins and caps), one otherwise. */
function maxDraws(scene: Scene): number {
  return runKinds(scene).reduce((n, k) => n + (k === 'segment' ? 2 : 1), 0);
}

const WHITE_RGBA = { r: 255, g: 255, b: 255, a: 255 };
const BLUE = { r: 0, g: 114, b: 178, a: 255 };
const EMPTY_STROKE = { dash: null, join: 'miter', cap: 'butt', snap: false };

function sceneOf(marks: unknown[], background = WHITE_RGBA): string {
  return JSON.stringify({ size: { w: 640, h: 400 }, background, marks });
}
type Line = { a: Pt; b: Pt };
function lines(scene: Scene, color: string): Line[] {
  return scene.marks
    .filter((m) => m.kind === 'line' && m.stroke && hex(m.stroke.color) === color)
    .map((m) => ({ a: m.a!, b: m.b! }));
}

/** First device row of a snapped line of CSS width 1 at CSS `y`, and its device height. */
function band(y: number, dpr: number): { top: number; rows: number } {
  const rows = Math.max(1, Math.round(dpr));
  const d = y * dpr;
  const top = rows % 2 === 1 ? Math.floor(d) - (rows - 1) / 2 : Math.round(d) - rows / 2;
  return { top, rows };
}

test.describe('batching and stats', () => {
  test.use({ deviceScaleFactor: 1 });

  test('empty-axes draws in at most one call per same-kind run (two for Path and Line runs)', async ({ page }, testInfo) => {
    await open(page);
    const { json, scene } = await fixture(page, 'empty-axes');
    const { stats } = await render(page, json);
    testInfo.annotations.push({ type: 'backend', description: stats.backend });
    expect(runs(scene)).toBe(1);
    expect(stats.drawCalls).toBeGreaterThan(0);
    expect(stats.drawCalls).toBeLessThanOrEqual(maxDraws(scene));
    expect(stats.instances).toBe(scene.marks.filter((m) => m.kind === 'line').length);
  });

  test('100,000 consecutive Rects are one draw call', async ({ page }) => {
    await open(page);
    const marks = [];
    for (let i = 0; i < 100_000; i++) {
      const x = (i % 400) * 1.5;
      const y = Math.floor(i / 400) * 1.5;
      marks.push({ kind: 'rect', rect: { x, y, w: 1, h: 1 }, fill: { color: { r: i % 256, g: 80, b: 160, a: 255 } } });
    }
    const { stats } = await render(page, sceneOf(marks));
    expect(stats.drawCalls).toBe(1);
    expect(stats.instances).toBe(100_000);
  });

  test('10,000 consecutive Points are one draw call', async ({ page }) => {
    await open(page);
    const marks = [];
    for (let i = 0; i < 10_000; i++) {
      marks.push({
        kind: 'point',
        at: { x: 5 + (i % 100) * 6, y: 5 + Math.floor(i / 100) * 3.5 },
        radius: 2,
        style: { fill: { r: 200, g: i % 256, b: 40, a: 255 }, stroke: null },
      });
    }
    const { stats } = await render(page, sceneOf(marks));
    expect(stats.drawCalls).toBe(1);
    expect(stats.instances).toBe(10_000);
  });

  test('a run of Path marks is a segment draw and a join draw, plus one draw per extra 64 dash patterns', async ({
    page,
  }) => {
    await open(page);
    const zig = (i: number, dash: boolean) => ({
      kind: 'path',
      pts: [
        { x: 5, y: 5 + i },
        { x: 50, y: 20 + i },
        { x: 100, y: 5 + i },
        { x: 150, y: 20 + i },
      ],
      curve: 'linear',
      stroke: {
        color: BLUE,
        width: 1,
        dash: dash ? { pattern: [2 + i, 2], offset: 0 } : null,
        join: 'miter',
        cap: 'butt',
        snap: false,
      },
      hit: null,
    });
    const solid = Array.from({ length: 10 }, (_, i) => zig(i, false));
    let { stats } = await render(page, sceneOf(solid));
    expect(stats.drawCalls).toBe(2);
    expect(stats.instances).toBe(10 * 3 + 10 * 2);
    // 64 distinct patterns fit one table; the 65th starts a second one.
    stats = (await render(page, sceneOf(Array.from({ length: 64 }, (_, i) => zig(i, true))))).stats;
    expect(stats.drawCalls).toBe(2);
    stats = (await render(page, sceneOf(Array.from({ length: 65 }, (_, i) => zig(i, true))))).stats;
    expect(stats.drawCalls).toBe(4);
    expect(stats.instances).toBe(65 * 3 + 65 * 2);
  });

  test('alternating kinds keep draw order and one draw per run', async ({ page }) => {
    await open(page);
    // A red rect, then a blue Line across it, then a green Point on top of both.
    const marks = [
      { kind: 'rect', rect: { x: 10, y: 10, w: 100, h: 100 }, fill: { color: { r: 255, g: 0, b: 0, a: 255 } } },
      { kind: 'line', a: { x: 0, y: 60 }, b: { x: 200, y: 60 }, stroke: { color: BLUE, width: 20, ...EMPTY_STROKE } },
      {
        kind: 'point',
        at: { x: 60, y: 60 },
        radius: 8,
        style: { fill: { r: 0, g: 200, b: 0, a: 255 }, stroke: null },
      },
      { kind: 'rect', rect: { x: 300, y: 10, w: 20, h: 20 }, fill: { color: { r: 1, g: 2, b: 3, a: 255 } } },
    ];
    const { stats } = await render(page, sceneOf(marks));
    expect(stats.drawCalls).toBe(4);
    expect(stats.instances).toBe(4);
    await snapshot(page);
    expect(await pixel(page, 20, 20)).toEqual([255, 0, 0, 255]);
    expect(await pixel(page, 20, 60)).toEqual(rgba(BLUE));
    expect(await pixel(page, 60, 60)).toEqual([0, 200, 0, 255]);
    expect(await pixel(page, 310, 20)).toEqual([1, 2, 3, 255]);
    expect(await pixel(page, 500, 300)).toEqual(WHITE);
  });
});

for (const dpr of [1, 1.5, 2, 3]) {
  test.describe(`DPR ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr });

    test('backing size is round(css * dpr) and the background is exact', async ({ page }) => {
      await open(page);
      const bg = { r: 12, g: 34, b: 56, a: 255 };
      const marks = [
        { kind: 'rect', rect: { x: 100, y: 100, w: 50, h: 50 }, fill: { color: { r: 200, g: 10, b: 10, a: 255 } } },
      ];
      const { backing } = await render(page, sceneOf(marks, bg), 320, 124);
      expect(backing).toEqual([Math.round(320 * dpr), Math.round(124 * dpr)]);
      await snapshot(page);
      expect(await pixel(page, 1, 1)).toEqual(rgba(bg));
    });

    test('empty-axes: axis and gridline are crisp and the background is scene.background', async ({ page }) => {
      await open(page);
      const { json, scene } = await fixture(page, 'empty-axes');
      const { backing } = await render(page, json);
      expect(backing).toEqual([Math.round(640 * dpr), Math.round(400 * dpr)]);
      await snapshot(page);
      expect(await pixel(page, 1, 1)).toEqual(rgba(scene.background));

      const axes = lines(scene, AXIS);
      const horizontal = axes.filter((l) => l.a.y === l.b.y && l.a.x !== l.b.x);
      const axis = horizontal.reduce((best, l) => (l.a.y > best.a.y ? l : best));
      const grid = lines(scene, GRID)
        .filter((l) => l.a.y === l.b.y)
        .sort((p, q) => p.a.y - q.a.y);
      const middle = grid[Math.floor(grid.length / 2)];
      const ticks = axes
        .filter((l) => l.a.x === l.b.x && Math.min(l.a.y, l.b.y) === axis.a.y)
        .sort((p, q) => p.a.x - q.a.x);
      const sampleX = (ticks[0].a.x + ticks[1].a.x) / 2;
      const col = await column(page, Math.floor(sampleX * dpr));
      for (const [line, color] of [
        [axis, AXIS],
        [middle, GRID],
      ] as const) {
        const { top, rows } = band(line.a.y, dpr);
        for (let r = top; r < top + rows; r++) expect(col[r], `${color} row ${r}`).toEqual(hexToRgba(color));
        expect(col[top - 1], `above ${color}`).toEqual(WHITE);
        expect(col[top + rows], `below ${color}`).toEqual(WHITE);
      }
    });
  });
}

test.describe('marks and robustness', () => {
  test.use({ deviceScaleFactor: 1 });

  test('all-marks renders and the first Point has its fill at the centre', async ({ page }) => {
    await open(page);
    const { json, scene } = await fixture(page, 'all-marks');
    await render(page, json, 340, 360);
    await snapshot(page);
    const point = scene.marks.find((m) => m.kind === 'point')!;
    expect(point.style!.fill.a).toBe(255);
    const f = point.style!.fill;
    expect(await pixel(page, Math.round(point.at!.x), Math.round(point.at!.y))).toEqual([f.r, f.g, f.b, f.a]);
  });

  test('a half-transparent Rect blends over the background', async ({ page }) => {
    await open(page);
    const marks = [
      { kind: 'rect', rect: { x: 0, y: 0, w: 50, h: 50 }, fill: { color: { r: 0, g: 0, b: 0, a: 128 } } },
    ];
    await render(page, sceneOf(marks), 100, 100);
    await snapshot(page);
    // Canvas2D gives 255 - 255 * 128 / 255 = 127 here; allow one level for backends that round differently.
    const [r, g, b, a] = await pixel(page, 10, 10);
    for (const v of [r, g, b]) expect(Math.abs(v - 127)).toBeLessThanOrEqual(1);
    expect(a).toBe(255);
  });

  test('a Point with a stroke draws the stroke band and the fill inside it', async ({ page }) => {
    await open(page);
    const marks = [
      {
        kind: 'point',
        at: { x: 50, y: 50 },
        radius: 20,
        style: { fill: { r: 255, g: 0, b: 0, a: 255 }, stroke: { color: BLUE, width: 6, ...EMPTY_STROKE } },
      },
    ];
    await render(page, sceneOf(marks), 100, 100);
    await snapshot(page);
    expect(await pixel(page, 50, 50)).toEqual([255, 0, 0, 255]);
    expect(await pixel(page, 70, 50)).toEqual(rgba(BLUE)); // d = 20.5 from the centre, inside the band
    expect(await pixel(page, 80, 50)).toEqual(WHITE);
  });

  test('size 0x0 and NaN dpr throw nothing and draw nothing', async ({ page }) => {
    await open(page);
    const { json } = await fixture(page, 'empty-axes');
    const result = await page.evaluate(async (json) => {
      const glue = (window as unknown as { glue: Glue }).glue;
      const out: { error: string | null; stats: Stats | null }[] = [];
      for (const [w, h, dpr] of [
        [0, 0, 1],
        [640, 400, Number.NaN],
        [Number.NaN, 400, 1],
      ]) {
        const canvas = document.createElement('canvas');
        document.body.append(canvas);
        let error: string | null = null;
        try {
          await glue.fixture_render_gpu(canvas, json, w, h, dpr);
        } catch (e) {
          error = String(e);
        }
        out.push({ error, stats: glue.fixture_gpu_stats() });
      }
      return out;
    }, json);
    for (const r of result) {
      expect(r.error).toBeNull();
      expect(r.stats).toMatchObject({ drawCalls: 0, instances: 0 });
    }
  });

  test('rendering again on the same canvas reuses the renderer and resizes', async ({ page }) => {
    await open(page);
    const { json } = await fixture(page, 'empty-axes');
    const result = await page.evaluate(async (json) => {
      const glue = (window as unknown as { glue: Glue }).glue;
      const canvas = document.createElement('canvas');
      document.body.append(canvas);
      await glue.fixture_render_gpu(canvas, json, 640, 400, 1);
      const first = glue.fixture_gpu_stats()!;
      await glue.fixture_render_gpu(canvas, json, 320, 200, 1);
      return { first, second: glue.fixture_gpu_stats()!, size: [canvas.width, canvas.height] };
    }, json);
    expect(result.second.drawCalls).toBe(result.first.drawCalls);
    expect(result.size).toEqual([320, 200]);
  });

  test('invalid scene JSON rejects', async ({ page }) => {
    await open(page);
    const err = await page.evaluate(async () => {
      const glue = (window as unknown as { glue: Glue }).glue;
      try {
        await glue.fixture_render_gpu(document.createElement('canvas'), '', 10, 10, 1);
        return null;
      } catch (e) {
        return String(e);
      }
    });
    expect(err).not.toBeNull();
  });

  test('a Path of 1,000,000 points renders', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await open(page);
    const result = await page.evaluate(async () => {
      const { Gen } = await import(/* @vite-ignore */ '/tests/fixtures/gen.ts');
      const g = new Gen(42);
      const n = 1_000_000;
      const k = (2 * Math.PI * 20) / 640;
      const pts: { x: number; y: number }[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 640;
        pts[i] = { x, y: 200 + 150 * Math.sin(x * k) + g.normal() };
      }
      const json = JSON.stringify({
        size: { w: 640, h: 400 },
        background: { r: 255, g: 255, b: 255, a: 255 },
        marks: [
          {
            kind: 'path',
            pts,
            curve: 'linear',
            stroke: { color: { r: 0, g: 114, b: 178, a: 255 }, width: 1, dash: null, join: 'round', cap: 'butt', snap: false },
          },
        ],
      });
      const glue = (window as unknown as { glue: Glue }).glue;
      const canvas = document.createElement('canvas');
      document.body.append(canvas);
      const t0 = performance.now();
      await glue.fixture_render_gpu(canvas, json, 640, 400, 1);
      return { ms: performance.now() - t0, w: canvas.width, h: canvas.height, stats: glue.fixture_gpu_stats()! };
    });
    testInfo.annotations.push({ type: '1M-point render', description: `${Math.round(result.ms)} ms (init + parse + draw), ${result.stats.backend}` });
    expect([result.w, result.h]).toEqual([640, 400]);
    // One draw of 999,999 segments and one of joins (every vertex of the noisy path but the ends).
    expect(result.stats.drawCalls).toBe(2);
    expect(result.stats.instances).toBeGreaterThan(999_999 + 900_000);
    expect(result.stats.instances).toBeLessThanOrEqual(999_999 + 999_998);
  });
});

test.describe('backend selection', () => {
  test.use({ deviceScaleFactor: 1 });

  /** Whether this page has a WebGPU adapter. */
  async function hasAdapter(page: Page): Promise<boolean> {
    return page.evaluate(async () => {
      const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      if (!gpu) return false;
      try {
        return (await gpu.requestAdapter()) != null;
      } catch {
        return false;
      }
    });
  }

  test("'auto' picks WebGPU when there is an adapter, else WebGL2", async ({ page }, testInfo) => {
    await open(page);
    const adapter = await hasAdapter(page);
    const { json } = await fixture(page, 'empty-axes');
    const { stats } = await render(page, json);
    testInfo.annotations.push({ type: 'backend', description: stats.backend });
    expect(stats.backend).toBe(adapter ? 'webgpu' : 'webgl2');
    if (testInfo.project.name === 'chromium-webgl2') expect(stats.backend).toBe('webgl2');
  });

  test("forcing 'webgpu' draws on WebGPU with an adapter and rejects with WebGpuUnavailable without", async ({ page }, testInfo) => {
    await open(page, 'webgpu');
    const adapter = await hasAdapter(page);
    const { json } = await fixture(page, 'empty-axes');
    const result = await page.evaluate(async (json) => {
      const glue = (window as unknown as { glue: Glue }).glue;
      try {
        await glue.fixture_render_gpu(document.createElement('canvas'), json, 640, 400, 1);
        return { error: null, backend: glue.fixture_gpu_stats()!.backend };
      } catch (e) {
        return { error: (e as Error).message, backend: null };
      }
    }, json);
    if (adapter) {
      expect(result).toEqual({ error: null, backend: 'webgpu' });
    } else {
      expect(result.error).toContain('WebGpuUnavailable');
    }
    if (testInfo.project.name === 'chromium-webgl2') expect(adapter).toBe(false);
  });

  test("forcing 'webgl2' uses WebGL2 even with a WebGPU adapter", async ({ page }) => {
    await open(page, 'webgl2');
    const { json, scene } = await fixture(page, 'empty-axes');
    const { stats } = await render(page, json);
    await snapshot(page);
    expect(stats.backend).toBe('webgl2');
    expect(await pixel(page, 1, 1)).toEqual(rgba(scene.background));
  });
});

test.describe('a lost device', () => {
  test.use({ deviceScaleFactor: 1 });

  test('rejects the render instead of hanging, and the next new canvas gets a new device', async ({ page }) => {
    await open(page);
    const { json } = await fixture(page, 'empty-axes');
    const first = await render(page, json);
    test.skip(first.stats.backend !== 'webgpu', 'destroying the device is a WebGPU lane test');
    const result = await page.evaluate(
      async ({ json }) => {
        const glue = (window as unknown as { glue: Glue }).glue;
        const canvas = document.getElementById('c') as HTMLCanvasElement;
        const attempt = async (c: HTMLCanvasElement) => {
          try {
            await glue.fixture_render_gpu(c, json, 640, 400, 1);
            return null;
          } catch (e) {
            return (e as Error).message;
          }
        };
        if (!glue.fixture_gpu_destroy_device()) return { error: 'no device to destroy' };
        // The browser reports the loss asynchronously.
        for (let i = 0; i < 100 && !glue.fixture_gpu_lost(); i++) await new Promise((r) => setTimeout(r, 20));
        const lost = glue.fixture_gpu_lost();
        const sameCanvas = await attempt(canvas);
        const fresh = document.createElement('canvas');
        document.body.append(fresh);
        const newCanvas = await attempt(fresh);
        return { lost, sameCanvas, newCanvas, after: glue.fixture_gpu_lost() ?? null, backend: glue.fixture_gpu_stats()?.backend };
      },
      { json },
    );
    // The new device may be a WebGL2 one: 'auto' falls back when WebGPU cannot make a device again.
    expect(result).toMatchObject({ after: null, newCanvas: null });
    // The reason is the browser's: "Destroyed", or "Unknown" when the runner lost the device first.
    expect(result.lost).toBeTruthy();
    expect(result.sameCanvas).toContain('the gpu device was lost');
  });
});
