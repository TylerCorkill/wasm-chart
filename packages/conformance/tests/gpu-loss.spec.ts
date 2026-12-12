import { expect, test, type Page } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

// GPU device and context loss (WART-40) through the public API of @wasmchart/gpu, with the
// gpu package's test hook (`loseDevice`, X7) and the test wasm on the X15 fixture page. Run
// `pnpm build:wasm:test` first. FIXTURE_PAGE points the spec at another fixture server.
//
// "Redraw" = WART-27's pixelmatch comparison (threshold 0.1, anti-aliased pixels ignored, at most
// 0.5% of pixels different) of each canvas element's screenshot before and after the loss, plus
// `render` + 1 for that chart. The CI runner's software WebGPU canvas screenshots blank (WART-24),
// so there the pixel half is skipped with an annotation and the counters carry the proof;
// chromium-webgl2 and real GPUs compare pixels.
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const MAX_DIFF = 0.005;

test.use({ timezoneId: 'UTC' });

interface Counters {
  parse: number;
  ingest: number;
  transform: number;
  layout: number;
  marks: number;
  render: number;
}
interface Hook {
  counters(): Counters;
  whenRendered(): Promise<void>;
  svg(): string;
  loseDevice(): void;
}
interface T {
  line(el: HTMLElement, seed?: number): unknown;
  histogram(el: HTMLElement): unknown;
  cell(w?: number, h?: number): HTMLElement;
  /** Blanks every canvas (setting its width clears it), so only a new draw can bring pixels back. */
  blank(): void;
  hook(chart: unknown): Hook;
  columns(seed: number): Record<string, Float64Array>;
  m: { init(o: object): Promise<void>; createChart(el: HTMLElement, spec: unknown): unknown };
  consoleLines: string[];
}
declare global {
  interface Window {
    t: T;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    c: any[];
  }
}

/** Opens the fixture page, loads @wasmchart/gpu with the test wasm and installs `window.t`. */
async function setup(page: Page, init: object = {}): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __lines: string[] }).__lines = [];
    for (const k of ['log', 'info', 'warn', 'error'] as const) {
      const original = console[k].bind(console);
      console[k] = (...args: unknown[]) => {
        (window as unknown as { __lines: string[] }).__lines.push(`${k}: ${args.map(String).join(' ')}`);
        original(...args);
      };
    }
  });
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
  await page.evaluate(async (initOptions) => {
    const m = (await window.fixturePage.loadPackage('gpu')) as unknown as T['m'] & { register(...d: unknown[]): void; line: unknown; histogram: unknown };
    await m.init({ wasm: '/packages/conformance/wasm/gpu.test.wasm', ...initOptions });
    const glue = await import(/* @vite-ignore */ '/packages/conformance/wasm/gpu.test.js');
    const { Gen, walk } = (await import(/* @vite-ignore */ '/tests/fixtures/gen.ts')) as typeof import('../../../tests/fixtures/gen');
    glue.fixture_use_fixed_metrics(true);
    m.register(m.line, m.histogram);
    const columns = (seed: number) => {
      const gen = new Gen(seed);
      return { t: Float64Array.from({ length: 100 }, (_, i) => i), ms: walk(gen, 100) };
    };
    const hook = (chart: unknown) => (chart as Record<symbol, never>)[Symbol.for('wasmchart.test')] as Hook;
    const cell = (w = 320, h = 200) => {
      const el = document.createElement('div');
      el.style.cssText = `width:${w}px;height:${h}px;display:inline-block`;
      document.body.appendChild(el);
      return el;
    };
    const t: Partial<T> = {
      m,
      hook,
      cell,
      blank: () => {
        for (const canvas of document.querySelectorAll('canvas')) canvas.width = canvas.width;
      },
      columns,
      line: (el, seed = 42) =>
        m.createChart(el, { type: 'line', x: { field: 't' }, y: { field: 'ms' }, series: [{ id: 'a', data: columns(seed) }] }),
      histogram: (el) =>
        m.createChart(el, {
          type: 'histogram',
          data: { values: Float64Array.from({ length: 300 }, (_, i) => (i * 7) % 40) },
          bins: { thresholds: [0, 10, 20, 30, 40] },
        }),
    };
    window.t = t as T;
  }, init);
}

async function lines(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __lines: string[] }).__lines);
}

/** The canvas of the `i`th chart as a PNG. */
async function shot(page: Page, i: number): Promise<Buffer> {
  return page.locator('canvas').nth(i).screenshot();
}

function blank(png: Buffer): boolean {
  const { data } = PNG.sync.read(png);
  for (let i = 4; i < data.length; i += 4) {
    if (data[i] !== data[0] || data[i + 1] !== data[1] || data[i + 2] !== data[2]) return false;
  }
  return true;
}

function diffRatio(a: Buffer, b: Buffer): number {
  const x = PNG.sync.read(a);
  const y = PNG.sync.read(b);
  expect([y.width, y.height]).toEqual([x.width, x.height]);
  return pixelmatch(x.data, y.data, undefined, x.width, x.height, { threshold: 0.1, includeAA: false }) / (x.width * x.height);
}

/**
 * Compares screenshots taken before and after, unless a before shot is blank (the runner's
 * software WebGPU): then nothing visible can be compared and that is recorded on the test.
 */
function expectSamePixels(before: Buffer[], after: Buffer[], label: string): void {
  if (before.every(blank)) {
    test.info().annotations.push({ type: 'pixels-skipped', description: `${label}: the runner's WebGPU canvas screenshots blank (WART-24)` });
    return;
  }
  before.forEach((b, i) => {
    expect(blank(b), `${label}: chart ${i} drew nothing before the loss`).toBe(false);
    expect(diffRatio(b, after[i]!), `${label}: chart ${i} differs after the loss`).toBeLessThanOrEqual(MAX_DIFF);
  });
}

const NO_WEBGL_CAP = /too many active webgl contexts/i;

test.describe('gpu: device and context loss', () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== 'chromium', 'the gpu package needs WebGPU or WebGL2, absent from CI runners outside chromium');
  });

  test('a line chart and a histogram redraw after a loss, running render only', async ({ page }) => {
    await setup(page);
    await page.evaluate(async () => {
      window.c = [window.t.line(window.t.cell()), window.t.histogram(window.t.cell())];
      await Promise.all(window.c.map((c) => window.t.hook(c).whenRendered()));
    });
    const before = [await shot(page, 0), await shot(page, 1)];
    const r = await page.evaluate(async () => {
      const read = () => window.t.hook(window.c[0]).counters();
      const a = read();
      window.t.blank();
      window.t.hook(window.c[0]).loseDevice();
      await Promise.all(window.c.map((c) => window.t.hook(c).whenRendered()));
      return { a, b: read(), backend: window.c.map((c) => c.backend as string) };
    });
    // The counters are the page's (one wasm instance), so the two charts' draws add up.
    expect(r.b.render).toBe(r.a.render + 2);
    expect({ ...r.b, render: 0 }, 'no other stage ran').toEqual({ ...r.a, render: 0 });
    expect(new Set(r.backend).size).toBe(1);
    expectSamePixels(before, [await shot(page, 0), await shot(page, 1)], 'line + histogram');
    // The recovered chart keeps drawing: new data on the line chart equals a chart made with it.
    await page.evaluate(async () => {
      window.c[0].setData('a', window.t.columns(7));
      window.c.push(window.t.line(window.t.cell(), 7));
      await Promise.all(window.c.map((c) => window.t.hook(c).whenRendered()));
    });
    expectSamePixels([await shot(page, 2)], [await shot(page, 0)], 'a recovered chart after setData');
  });

  test('30 charts on backend auto redraw after one loss and no WebGL context warning appears', async ({ page }) => {
    test.setTimeout(120_000);
    await setup(page);
    await page.evaluate(async () => {
      window.c = [];
      for (let i = 0; i < 30; i++) window.c.push(window.t.line(window.t.cell(200, 120), i + 1));
      await Promise.all(window.c.map((c) => window.t.hook(c).whenRendered()));
    });
    const before: Buffer[] = [];
    for (let i = 0; i < 30; i++) before.push(await shot(page, i));
    const r = await page.evaluate(async () => {
      const read = () => window.t.hook(window.c[0]).counters().render;
      const a = read();
      window.t.blank();
      window.t.hook(window.c[0]).loseDevice();
      await Promise.all(window.c.map((c) => window.t.hook(c).whenRendered()));
      return { a, b: read() };
    });
    // One shared counter: each of the 30 charts drew once.
    expect(r.b).toBe(r.a + 30);
    const after: Buffer[] = [];
    for (let i = 0; i < 30; i++) after.push(await shot(page, i));
    expectSamePixels(before, after, '30 charts');
    const messages = await lines(page);
    expect(messages.filter((l) => NO_WEBGL_CAP.test(l))).toEqual([]);
  });

  test('two losses in a row each redraw (WebGPU)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-webgpu', 'WebGPU loses and recovers a device; WebGL2 is covered by the first tests');
    await setup(page);
    await page.evaluate(async () => {
      window.c = [window.t.line(window.t.cell())];
      await window.t.hook(window.c[0]).whenRendered();
    });
    const before = await shot(page, 0);
    for (let round = 0; round < 2; round++) {
      const r = await page.evaluate(async () => {
        const hook = window.t.hook(window.c[0]);
        const a = hook.counters();
        window.t.blank();
        hook.loseDevice();
        await hook.whenRendered();
        return { a, b: hook.counters() };
      });
      expect(r.b.render, `loss ${round + 1}`).toBe(r.a.render + 1);
      expect({ ...r.b, render: 0 }).toEqual({ ...r.a, render: 0 });
      expectSamePixels([before], [await shot(page, 0)], `loss ${round + 1}`);
    }
  });

  test('setData while the loss is held shows the new data after recovery (WebGPU)', async ({ page }, testInfo) => {
    // The loss cannot be held in WebGL2 (the context is restored by the browser, not requested),
    // so there is nothing to test; the draw after recovery is covered by the first tests.
    test.skip(testInfo.project.name !== 'chromium-webgpu', 'WebGL2 cannot hold a loss: WART-40 follow-up to hold a WebGL2 restore');
    await setup(page);
    await page.evaluate(async () => {
      window.c = [window.t.line(window.t.cell()), window.t.line(window.t.cell(), 7)];
      await Promise.all(window.c.map((c) => window.t.hook(c).whenRendered()));
    });
    const control = await shot(page, 1);
    const r = await page.evaluate(async () => {
      const hook = window.t.hook(window.c[0]);
      const gpu = (navigator as unknown as { gpu: { requestAdapter: (o?: object) => Promise<unknown> } }).gpu;
      const real = gpu.requestAdapter.bind(gpu);
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      gpu.requestAdapter = async (o) => {
        await held;
        return real(o);
      };
      hook.loseDevice();
      const during = hook.counters();
      // The new data, updated while lost.
      window.c[0].setData('a', window.t.columns(7));
      for (let i = 0; i < 5; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
      const stillLost = hook.counters();
      let settled = false;
      void hook.whenRendered().then(() => (settled = true));
      await new Promise((resolve) => setTimeout(resolve, 50));
      const settledWhileLost = settled;
      release();
      await hook.whenRendered();
      gpu.requestAdapter = real;
      return { during, stillLost, settledWhileLost, after: hook.counters(), svg: hook.svg(), controlSvg: window.t.hook(window.c[1]).svg() };
    });
    // Stages ran for the new data, but nothing was drawn until the recovery.
    expect(r.stillLost.render).toBe(r.during.render);
    expect(r.stillLost.ingest).toBe(r.during.ingest + 1);
    expect(r.settledWhileLost).toBe(false);
    // Both charts on the page draw once (the counters are the page's).
    expect(r.after.render).toBe(r.during.render + 2);
    expect(r.svg).toBe(r.controlSvg);
    expectSamePixels([control], [await shot(page, 0)], 'setData while lost');
  });

  test('a recovery that finds no adapter tries 3 times, warns once and leaves the backend (WebGPU)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-webgpu', 'WebGPU only');
    await setup(page);
    await page.evaluate(async () => {
      window.c = [window.t.line(window.t.cell())];
      await window.t.hook(window.c[0]).whenRendered();
      window.c.push(window.t.cell());
    });
    const r = await page.evaluate(async () => {
      const gpu = (navigator as unknown as { gpu: { requestAdapter: (o?: object) => Promise<unknown> } }).gpu;
      const real = gpu.requestAdapter.bind(gpu);
      let requests = 0;
      gpu.requestAdapter = async () => {
        requests++;
        return null;
      };
      const contexts: string[] = [];
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: never[]) {
        contexts.push(type);
        return (getContext as (...a: unknown[]) => unknown).call(this, type, ...rest) as never;
      } as never;
      const offscreen = OffscreenCanvas.prototype.getContext;
      OffscreenCanvas.prototype.getContext = function (this: OffscreenCanvas, type: string, ...rest: never[]) {
        contexts.push(type);
        return (offscreen as (...a: unknown[]) => unknown).call(this, type, ...rest) as never;
      } as never;
      const hook = window.t.hook(window.c[0]);
      hook.loseDevice();
      // The give-up prints its warning: wait for that, not for a time.
      const lines = (window as unknown as { __lines: string[] }).__lines;
      while (!lines.some((l) => l.includes('[wasmchart W050]'))) await new Promise((resolve) => setTimeout(resolve, 0));
      let settled = false;
      void hook.whenRendered().then(() => (settled = true));
      await new Promise((resolve) => setTimeout(resolve, 100));
      // A chart made after the give-up returns normally and stays blank.
      let threw = false;
      try {
        window.c.push(window.t.line(window.t.cell()));
      } catch {
        threw = true;
      }
      gpu.requestAdapter = real;
      return { requests, settled, threw, backend: window.c[0].backend as string, contexts: contexts.filter((c) => c === 'webgl2' || c === 'webgl') };
    });
    expect(r.requests).toBe(3);
    expect(r.settled).toBe(false);
    expect(r.threw).toBe(false);
    expect(r.backend).toBe('webgpu');
    expect(r.contexts).toEqual([]);
    const warnings = (await lines(page)).filter((l) => l.includes('[wasmchart W050]'));
    expect(warnings).toEqual(['warn: [wasmchart W050] GPU lost and could not be recovered']);
  });

  test('with warnings: false the give-up prints nothing (WebGPU)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-webgpu', 'WebGPU only');
    await setup(page, { warnings: false });
    const requests = await page.evaluate(async () => {
      window.c = [window.t.line(window.t.cell())];
      await window.t.hook(window.c[0]).whenRendered();
      const gpu = (navigator as unknown as { gpu: { requestAdapter: (o?: object) => Promise<unknown> } }).gpu;
      let n = 0;
      gpu.requestAdapter = async () => {
        n++;
        return null;
      };
      window.t.hook(window.c[0]).loseDevice();
      while (n < 3) await new Promise((resolve) => setTimeout(resolve, 0));
      // The give-up follows the third answer within the same few microtasks; let tasks run.
      for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
      return n;
    });
    expect(requests).toBe(3);
    expect((await lines(page)).filter((l) => l.includes('W050'))).toEqual([]);
  });
});
