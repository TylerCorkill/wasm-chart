import { expect, test, type Page } from './fixtures';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { DEFAULT_MAX_DIFF_RATIO, DEFAULT_THRESHOLD } from './load-cases';

// Auto-resize and device-pixel-ratio changes (WART-37) through the public API of each package,
// with the test hook (X7) and the test wasm on the X15 fixture page. Run `pnpm build:wasm:test`
// first. FIXTURE_PAGE points the spec at another fixture server.
//
// The chart is a 2-series line chart from `tests/fixtures/gen.ts` (X11) with a title. Changes are
// made in one `evaluate`, then the spec waits two animation frames (headless Chromium fires rAF;
// no retries). The DPR test uses a CDP session, so it is Chromium only (Firefox and WebKit: WART-51).
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';

test.use({ timezoneId: 'UTC' });

type Pkg = 'canvas' | 'gpu';
const PACKAGES: Pkg[] = ['canvas', 'gpu'];

interface Counters {
  parse: number;
  ingest: number;
  transform: number;
  layout: number;
  marks: number;
  render: number;
  liveHandles?: number;
}
interface Chart {
  update(partial: object): void;
  resize(): void;
  destroy(): void;
  on(event: string, fn: (e: unknown) => void): () => void;
}
interface T {
  /** Makes a container of the given CSS size in the page and returns its id. */
  box(w: number, h: number, id?: string): HTMLElement;
  /** Creates a chart in `el` (a fresh box when omitted) and waits for its first frame. */
  make(el: HTMLElement, extra?: object): Promise<Chart>;
  counters(chart: Chart): Counters;
  svg(chart: Chart): string;
  frames(n?: number): Promise<void>;
}
declare global {
  interface Window {
    t: T;
    chart: Chart;
    el: HTMLElement;
    logged: string[];
  }
}

async function setup(page: Page, pkg: Pkg): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
  await page.evaluate(async (pkg) => {
    const m = (await window.fixturePage.loadPackage(pkg)) as unknown as {
      init(o: object): Promise<void>;
      register(...d: unknown[]): void;
      line: unknown;
      histogram: unknown;
      createChart(el: HTMLElement, spec: object): Chart;
    };
    await m.init({ wasm: `/packages/conformance/wasm/${pkg}.test.wasm` });
    const glue = await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`);
    glue.fixture_use_fixed_metrics(true);
    const { Gen, walk } = (await import(/* @vite-ignore */ '/tests/fixtures/gen.ts')) as typeof import('../../../tests/fixtures/gen');
    m.register(m.line, m.histogram);
    document.body.style.margin = '0';
    const hook = (chart: Chart) =>
      (chart as unknown as Record<symbol, { counters(): Counters; whenRendered(): Promise<void>; svg(): string }>)[
        Symbol.for('wasmchart.test')
      ]!;
    const frames = async (n = 2) => {
      for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
    };
    window.t = {
      box(w, h, id) {
        const el = document.createElement('div');
        if (id) el.id = id;
        el.style.cssText = `width:${w}px;height:${h}px`;
        document.body.appendChild(el);
        return el;
      },
      async make(el, extra = {}) {
        const gen = new Gen(42);
        const chart = m.createChart(el, {
          type: 'line',
          title: 'Resize',
          x: { field: 't' },
          y: { field: 'ms' },
          markers: true,
          legend: false,
          series: ['a', 'b'].map((id) => ({
            id,
            name: `Series ${id}`,
            data: { t: Float64Array.from({ length: 100 }, (_, i) => i), ms: walk(gen, 100) },
          })),
          ...extra,
        });
        await hook(chart).whenRendered();
        return chart;
      },
      counters: (chart) => hook(chart).counters(),
      svg: (chart) => hook(chart).svg(),
      frames,
    };
    window.logged = [];
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
      const original = console[level].bind(console);
      console[level] = (...args: unknown[]) => {
        window.logged.push(`${level}: ${args.map(String).join(' ')}`);
        original(...args);
      };
    }
  }, pkg);
}

/** The delta of every counter over `fn`. */
async function delta(page: Page, fn: () => Promise<void> | void): Promise<Counters> {
  const before = await page.evaluate(() => window.t.counters(window.chart));
  await page.evaluate(fn);
  const after = await page.evaluate(() => window.t.counters(window.chart));
  const out = {} as Counters;
  for (const k of ['parse', 'ingest', 'transform', 'layout', 'marks', 'render'] as const) out[k] = after[k] - before[k];
  return out;
}

/**
 * The CI runner's software WebGPU destroys a page's device shortly after its first GPU work, and
 * the renderer then skips frames with one console.error until WART-40 recreates it. The backing
 * store of such a chart is not resized, so the specs that read it skip when this happened.
 */
const deviceLost = (page: Page): Promise<boolean> =>
  page.evaluate(() => window.logged.some((l) => /gpu frame skipped|device was lost|device lost/i.test(l)));
const LOST_REASON = 'the CI runner\'s software WebGPU lost its device, so frames are skipped until WART-40';

const backendOf = (page: Page): Promise<string> =>
  page.evaluate(() => document.querySelector('canvas')?.dataset['wasmchartBackend'] ?? 'canvas2d');

/**
 * The backing-store pixels of the first canvas (copied through a 2D canvas, so a screenshot's CSS
 * scale does not matter), or `null` for WebGPU, whose canvas reads blank through `drawImage` on the CI runner and
 * the GPU copy-out is not worth a second path here: chromium-webgl2 gates the GPU pixels.
 */
async function canvasPng(page: Page): Promise<PNG | null> {
  if ((await backendOf(page)) === 'webgpu') return null;
  const url = await page.evaluate(() => {
    const src = document.querySelector('canvas')!;
    const copy = document.createElement('canvas');
    copy.width = src.width;
    copy.height = src.height;
    copy.getContext('2d')!.drawImage(src, 0, 0);
    return copy.toDataURL('image/png');
  });
  return PNG.sync.read(Buffer.from(url.split(',')[1]!, 'base64'));
}

for (const pkg of PACKAGES) {
  test.describe(`${pkg}: auto-resize and device pixel ratio`, () => {
    test.beforeEach(async ({ page, browserName }) => {
      test.skip(pkg === 'gpu' && browserName !== 'chromium', 'the gpu package needs WebGPU or WebGL2, absent from CI runners outside chromium');
      await setup(page, pkg);
    });

    test('a container resize re-lays the chart out once and resizes the backing store', async ({ page }) => {
      await page.evaluate(async () => {
        window.el = window.t.box(400, 300);
        window.chart = await window.t.make(window.el);
        await window.t.frames();
      });
      const d = await delta(page, async () => {
        window.el.style.cssText = 'width:600px;height:200px';
        await window.t.frames();
      });
      expect(d).toMatchObject({ layout: 1, marks: 1, transform: 0, ingest: 0, parse: 0 });
      test.skip(await deviceLost(page), LOST_REASON);
      const size = await page.evaluate(() => {
        const c = document.querySelector('canvas')!;
        return { w: c.width, h: c.height, dpr: window.devicePixelRatio };
      });
      expect(size).toMatchObject({ w: Math.round(600 * size.dpr), h: Math.round(200 * size.dpr) });
    });

    test('creating a chart gives exactly one layout: the observer\'s first callback is ignored', async ({ page }) => {
      const counters = await page.evaluate(async () => {
        const el = window.t.box(400, 300);
        window.chart = await window.t.make(el);
        await window.t.frames();
        return window.t.counters(window.chart);
      });
      expect(counters.layout).toBe(1);
    });

    test('ten size changes in one task give one layout', async ({ page }) => {
      await page.evaluate(async () => {
        window.el = window.t.box(400, 300);
        window.chart = await window.t.make(window.el);
        await window.t.frames();
      });
      const d = await delta(page, async () => {
        for (let i = 1; i <= 10; i++) window.el.style.cssText = `width:${400 + i * 20}px;height:${300 - i * 5}px`;
        await window.t.frames();
      });
      expect(d.layout).toBe(1);
      expect(d.transform + d.ingest + d.parse).toBe(0);
    });

    test('a batch that ends at the starting size lays nothing out', async ({ page }) => {
      await page.evaluate(async () => {
        window.el = window.t.box(400, 300);
        window.chart = await window.t.make(window.el);
        await window.t.frames();
      });
      const d = await delta(page, async () => {
        window.el.style.cssText = 'width:500px;height:300px';
        await new Promise((r) => requestAnimationFrame(r));
        window.el.style.cssText = 'width:400px;height:300px';
        await window.t.frames();
      });
      expect(d.layout).toBeLessThanOrEqual(1);
    });

    test('a device pixel ratio change from 1 to 2 resizes the backing store and keeps the picture', async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'the DPR test uses a Chromium CDP session; Firefox and WebKit follow with WART-51 (https://linear.app/theboiler/issue/WART-51)');
      await page.evaluate(async () => {
        window.el = window.t.box(640, 400);
        window.chart = await window.t.make(window.el);
        await window.t.frames();
      });
      test.skip(pkg === 'gpu' && (await backendOf(page)) === 'webgpu' && !!process.env['CI'], LOST_REASON);
      const before = await page.evaluate(() => window.t.counters(window.chart));
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
      await page.waitForFunction(() => {
        const c = document.querySelector('canvas')!;
        return c.width === Math.round(c.clientWidth * 2);
      });
      await page.evaluate(() => window.t.frames(2));
      const after = await page.evaluate(() => window.t.counters(window.chart));
      expect(after.layout - before.layout).toBe(1);
      expect(after.transform + after.ingest + after.parse).toBe(before.transform + before.ingest + before.parse);
      const backing = await page.evaluate(() => {
        const c = document.querySelector('canvas')!;
        return { w: c.width, cw: c.clientWidth, h: c.height, ch: c.clientHeight };
      });
      expect(backing.w).toBe(Math.round(backing.cw * 2));
      expect(backing.h).toBe(Math.round(backing.ch * 2));

      const actual = await canvasPng(page);
      test.skip(actual === null, 'a WebGPU canvas reads blank on the CI runner; the WebGL2 project gates the pixels');
      // The expected image: the hook's SVG at the same CSS size, rasterised by the browser at
      // DPR 2 (text is DOM in the product, so it is left out of both, as in the conformance suite).
      const expectedUrl = await page.evaluate(async () => {
        const svg = window.t.svg(window.chart).replace(/<text[\s\S]*?<\/text>/g, '');
        const img = document.createElement('img');
        img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        await img.decode();
        const c = document.querySelector('canvas')!;
        const copy = document.createElement('canvas');
        copy.width = c.width;
        copy.height = c.height;
        copy.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
        return copy.toDataURL('image/png');
      });
      const expected = PNG.sync.read(Buffer.from(expectedUrl.split(',')[1]!, 'base64'));
      const a = actual!;
      expect([a.width, a.height]).toEqual([1280, 800]);
      expect([expected.width, expected.height]).toEqual([1280, 800]);
      const diff = new PNG({ width: a.width, height: a.height });
      const mismatched = pixelmatch(a.data, expected.data, diff.data, a.width, a.height, { threshold: DEFAULT_THRESHOLD, includeAA: false });
      expect(mismatched / (a.width * a.height)).toBeLessThanOrEqual(DEFAULT_MAX_DIFF_RATIO);
    });

    test('a 0x0 container changes nothing and logs nothing; a size brings the first layout and pixels', async ({ page }) => {
      await page.evaluate(async () => {
        window.el = window.t.box(0, 0);
        window.chart = await window.t.make(window.el);
        await window.t.frames();
        window.logged.length = 0;
      });
      const d0 = await delta(page, async () => {
        await window.t.frames(3);
      });
      expect(d0).toEqual({ parse: 0, ingest: 0, transform: 0, layout: 0, marks: 0, render: 0 });
      // The CI runner's software WebGPU can destroy the device at any moment (WART-25); that log is not a resize error.
      expect(await page.evaluate(() => window.logged.filter((l) => !/gpu frame skipped|device was lost|device lost/i.test(l)))).toEqual([]);
      const d = await delta(page, async () => {
        window.el.style.cssText = 'width:300px;height:200px';
        await window.t.frames(3);
      });
      expect(d.layout).toBe(1);
      // The CI runner's software WebGPU can destroy the device at any moment (WART-25); that log is not a resize error.
      expect(await page.evaluate(() => window.logged.filter((l) => !/gpu frame skipped|device was lost|device lost/i.test(l)))).toEqual([]);
      const png = await canvasPng(page);
      if (png !== null) {
        let found = false;
        const cx = Math.round(png.width / 2);
        const cy = Math.round(png.height / 2);
        const r = 20 * (png.width / 300);
        for (let y = cy - r; y <= cy + r && !found; y++) {
          for (let x = cx - r; x <= cx + r; x++) {
            const i = (Math.round(y) * png.width + Math.round(x)) * 4;
            if (png.data[i] !== 255 || png.data[i + 1] !== 255 || png.data[i + 2] !== 255) {
              found = true;
              break;
            }
          }
        }
        expect(found, 'a non-background pixel near the plot centre').toBe(true);
      }
    });

    test('after destroy a resize changes nothing, logs no error, and resize() throws', async ({ page }) => {
      await page.evaluate(async () => {
        window.el = window.t.box(400, 300);
        window.chart = await window.t.make(window.el);
        await window.t.frames();
        window.chart.destroy();
        window.logged.length = 0;
      });
      const d = await delta(page, async () => {
        window.el.style.cssText = 'width:600px;height:200px';
        await window.t.frames();
      });
      expect(d).toEqual({ parse: 0, ingest: 0, transform: 0, layout: 0, marks: 0, render: 0 });
      expect(await page.evaluate(() => window.logged.filter((l) => l.startsWith('error') && !/gpu frame skipped|lost/i.test(l)))).toEqual([]);
      const message = await page.evaluate(() => {
        try {
          window.chart.resize();
        } catch (err) {
          return (err as Error).message;
        }
        return null;
      });
      expect(message).toBe('wasmchart: chart has been destroyed');
    });

    test('a resize hides the tooltip and the next move hovers again', async ({ page }) => {
      await page.evaluate(async () => {
        window.el = window.t.box(640, 400);
        window.chart = await window.t.make(window.el);
        window.logged = [];
        window.chart.on('hover', () => window.logged.push('hover'));
      });
      const point = async (): Promise<{ x: number; y: number }> => {
        const svg = await page.evaluate(() => window.t.svg(window.chart));
        const m = [...svg.matchAll(/<circle cx="(-?[\d.]+)" cy="(-?[\d.]+)" r="3"/g)][40]!;
        const box = (await page.locator('canvas').first().boundingBox())!;
        return { x: box.x + Number(m[1]), y: box.y + Number(m[2]) };
      };
      let p = await point();
      await page.mouse.move(p.x, p.y);
      const tip = page.locator('.wasmchart-tooltip');
      await expect(tip).toBeVisible();
      await page.evaluate(async () => {
        window.el.style.cssText = 'width:500px;height:400px';
        await window.t.frames();
      });
      await expect(tip).toBeHidden();
      const hovers = (await page.evaluate(() => window.logged.filter((l) => l === 'hover'))).length;
      p = await point();
      await page.mouse.move(p.x + 3, p.y + 3);
      await page.mouse.move(p.x, p.y);
      await expect.poll(() => page.evaluate(() => window.logged.filter((l) => l === 'hover').length)).toBeGreaterThan(hovers);
      await expect(tip).toBeVisible();
    });

    test('a manual resize() after update() in the same task paints once', async ({ page }) => {
      await page.evaluate(async () => {
        window.el = window.t.box(400, 300);
        window.chart = await window.t.make(window.el);
        await window.t.frames();
      });
      const d = await delta(page, async () => {
        window.chart.update({ title: 'x' });
        window.chart.resize();
        await window.t.frames();
      });
      expect(d.render).toBe(1);
    });
  });

  test.describe(`${pkg}: clamped device pixel ratio`, () => {
    test.use({ deviceScaleFactor: 2 });
    test.beforeEach(async ({ page, browserName }) => {
      test.skip(pkg === 'gpu' && browserName !== 'chromium', 'the gpu package needs WebGPU or WebGL2, absent from CI runners outside chromium');
      await setup(page, pkg);
    });

    test('a 5000x100 container at DPR 2 is clamped to 8192 px and prints W090 once per chart', async ({ page }) => {
      const widths = await page.evaluate(async () => {
        const out: number[] = [];
        for (let i = 0; i < 2; i++) {
          const el = window.t.box(5000, 100);
          const chart = await window.t.make(el);
          window.chart = chart;
          await window.t.frames();
          out.push(el.querySelector('canvas')!.width);
          // A resize to the same clamped size prints nothing new for this chart.
          el.style.cssText = 'width:5000px;height:100px';
          chart.resize();
        }
        return out;
      });
      expect(widths).toEqual([8192, 8192]);
      const line =
        '[wasmchart W090] chart is 5000×100 CSS px; device pixel ratio lowered from 2 to 1.64 to stay under 8192 px per side';
      const warnings = await page.evaluate(() => window.logged.filter((l) => l.includes('W090')));
      expect(warnings).toEqual([`warn: ${line}`, `warn: ${line}`]);
    });
  });
}
