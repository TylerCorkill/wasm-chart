import { expect, test, type Page } from '@playwright/test';

// hover, leave and click events and the default tooltip (WART-38) through the public API of each
// package, on the X15 fixture page with the test wasm. Run `pnpm build:wasm:test` first.
// FIXTURE_PAGE points the spec at another fixture server.
//
// Pixel positions come from the hook's `svg()` (X7): with `markers: true` and no legend, every
// data point is a `<circle r="3">`, series after series in drawing order. Pointers move with real
// mouse and touch input at those canvas-relative coordinates.
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';

test.use({ timezoneId: 'UTC' });

type Pkg = 'canvas' | 'gpu';
const PACKAGES: Pkg[] = ['canvas', 'gpu'];
const N = 100;

interface Logged {
  type: string;
  series?: string | null;
  index?: number;
  datum?: Record<string, unknown>;
  items?: number;
  point?: { x: number; y: number };
  native?: string | null;
}

/** The page-side helpers `setup` installs as `window.t`. */
interface T {
  m: Record<string, (...a: never[]) => unknown>;
  container: HTMLElement;
  log: Logged[];
  chart: Chart;
  /** A line chart with `series` random walks of `N` points, markers on and no legend. */
  make(opts?: { series?: number; extra?: object; spec?: object }): Chart;
  svg(): string;
  whenRendered(): Promise<void>;
  watch(chart: Chart): void;
}
interface Chart {
  on(event: string, fn: (e: never) => void): () => void;
  update(partial: object): void;
  setData(id: string, columns: object): void;
  destroy(): void;
}

declare global {
  interface Window {
    t: T;
  }
}

async function setup(page: Page, pkg: Pkg): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
  await page.evaluate(async (pkg) => {
    const m = (await window.fixturePage.loadPackage(pkg)) as unknown as T['m'] & {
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
    const container = document.createElement('div');
    container.style.cssText = 'width:640px;height:400px';
    document.body.appendChild(container);
    const hook = () => (t.chart as unknown as Record<symbol, { whenRendered(): Promise<void>; svg(): string }>)[Symbol.for('wasmchart.test')]!;
    const t: T = {
      m,
      container,
      log: [],
      chart: undefined as never,
      make(opts = {}) {
        const gen = new Gen(42);
        const ids = ['a', 'b', 'c'].slice(0, opts.series ?? 3);
        const spec = opts.spec ?? {
          type: 'line',
          x: { field: 't' },
          y: { field: 'ms' },
          markers: true,
          legend: false,
          series: ids.map((id) => ({
            id,
            name: `Series ${id}`,
            data: { t: Float64Array.from({ length: 100 }, (_, i) => i), ms: walk(gen, 100) },
          })),
          ...opts.extra,
        };
        t.chart = m.createChart(container, spec);
        t.watch(t.chart);
        return t.chart;
      },
      svg: () => hook().svg(),
      whenRendered: () => hook().whenRendered(),
      watch(chart) {
        const plain = (e: Record<string, unknown>): Logged => ({
          type: e['type'] as string,
          series: e['series'] as string | null,
          index: e['index'] as number,
          datum: JSON.parse(JSON.stringify(e['datum'])),
          items: (e['items'] as unknown[]).length,
          point: e['point'] as { x: number; y: number },
          native: (e['nativeEvent'] as PointerEvent).pointerType,
        });
        chart.on('hover', ((e: never) => t.log.push(plain(e))) as never);
        chart.on('click', ((e: never) => t.log.push(plain(e))) as never);
        chart.on('leave', ((e: { nativeEvent: PointerEvent | null }) =>
          t.log.push({ type: 'leave', native: e.nativeEvent === null ? null : e.nativeEvent.pointerType })) as never);
      },
    };
    window.t = t;
  }, pkg);
}

/** Creates a chart and waits for its first frame. */
async function create(page: Page, opts: object = {}): Promise<void> {
  await page.evaluate(async (opts) => {
    window.t.make(opts);
    await window.t.whenRendered();
  }, opts);
}

/** Canvas-relative centres of the `<circle r="3">` marks, in drawing order. */
async function points(page: Page): Promise<{ x: number; y: number }[]> {
  const svg = await page.evaluate(() => window.t.svg());
  return [...svg.matchAll(/<circle cx="(-?[\d.]+)" cy="(-?[\d.]+)" r="3"/g)].map((m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
  }));
}

/** `<rect>` marks filled with the first palette colour: the histogram's bars. */
async function bars(page: Page): Promise<{ x: number; y: number; w: number; h: number }[]> {
  const svg = await page.evaluate(() => window.t.svg());
  return [...svg.matchAll(/<rect x="(-?[\d.]+)" y="(-?[\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="#0072b2"/g)].map(
    (m) => ({ x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }),
  );
}

async function canvasBox(page: Page): Promise<{ x: number; y: number }> {
  const box = await page.locator('canvas').first().boundingBox();
  return { x: box!.x, y: box!.y };
}

/** Moves the real mouse to canvas-relative (x, y). */
async function moveTo(page: Page, x: number, y: number): Promise<void> {
  const b = await canvasBox(page);
  await page.mouse.move(b.x + x, b.y + y);
}

/** Waits for the next two animation frames, so a queued hover hit-test has run. */
async function frames(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

async function log(page: Page): Promise<Logged[]> {
  await frames(page);
  return page.evaluate(() => window.t.log);
}

async function clearLog(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.t.log.length = 0;
  });
}

/**
 * A type change makes a new handle on the gpu package at once, which cannot make a new device,
 * and the CI runner's software WebGPU destroys its device soon after the first GPU work (WART-25
 * follow-up). WART-40's recovery does not help here: it only answers a loss the page did not
 * cause with a reason other than "destroyed" (or one `loseDevice()` simulates), and the runner's
 * loss says "destroyed"; a device made for a new chart takes an `await`. The same checks run in
 * chromium-webgl2.
 */
function skipTypeChangeOnWebGpuCi(pkg: Pkg, project: string): void {
  test.skip(pkg === 'gpu' && project === 'chromium-webgpu' && !!process.env.CI, "the CI runner's software WebGPU loses its device before a type change can make a new handle");
}

for (const pkg of PACKAGES) {
  test.describe(`${pkg}: events and tooltip`, () => {
    test.beforeEach(async ({ page, browserName }) => {
      test.skip(pkg === 'gpu' && browserName !== 'chromium', 'the gpu package needs WebGPU or WebGL2, absent from CI runners outside chromium');
      await setup(page, pkg);
    });

    test('hovering a point of a 3-series chart gives the series, the original row, the datum and 3 items', async ({ page }) => {
      await create(page);
      const pts = await points(page);
      expect(pts).toHaveLength(3 * N);
      // Series b, row 40.
      const p = pts[N + 40]!;
      await moveTo(page, p.x, p.y);
      const events = await log(page);
      expect(events).toHaveLength(1);
      const e = events[0]!;
      expect(e).toMatchObject({ type: 'hover', series: 'b', index: 40, items: 3 });
      expect(e.datum!['x']).toBe(40);
      expect(e.point!.x).toBeCloseTo(p.x, 1);
      expect(e.point!.y).toBeCloseTo(p.y, 1);
    });

    test('a missing value is never reported', async ({ page }) => {
      const ms = Array.from({ length: 10 }, (_, i) => i * 2);
      ms[5] = Number.NaN;
      await create(page, {
        spec: {
          type: 'line',
          x: { field: 't' },
          y: { field: 'ms' },
          markers: true,
          legend: false,
          series: [{ id: 'gap', data: { t: Array.from({ length: 10 }, (_, i) => i), ms } }],
        },
      });
      // 9 drawn points: row 5 is missing. Hovering where it would be reports a neighbour.
      const pts = await points(page);
      expect(pts).toHaveLength(9);
      await moveTo(page, (pts[4]!.x + pts[5]!.x) / 2, pts[4]!.y);
      const events = await log(page);
      expect(events.at(-1)).toMatchObject({ type: 'hover', series: 'gap' });
      expect([4, 6]).toContain(events.at(-1)!.index);
    });

    test('an unsorted series reports the original input row', async ({ page }) => {
      await create(page, {
        spec: {
          type: 'line',
          x: { field: 't' },
          y: { field: 'ms' },
          markers: true,
          legend: false,
          series: [{ id: 'unsorted', data: { t: [4, 2, 3, 1, 5], ms: [30, 10, 20, 5, 40] } }],
        },
      });
      const pts = await points(page);
      expect(pts).toHaveLength(5);
      // Drawn in x order: x = 1 is row 3, x = 4 is row 0.
      // (The first and last points sit on the plot's edge, where a pointer can land outside.)
      for (const [k, row] of [[1, 1], [2, 2], [3, 0]] as const) {
        await clearLog(page);
        await moveTo(page, pts[k]!.x, pts[k]!.y);
        const events = await log(page);
        expect(events.at(-1), `sorted point ${k}`).toMatchObject({ type: 'hover', series: 'unsorted', index: row });
        expect(events.at(-1)!.datum).toEqual({ x: k + 1, y: [5, 10, 20, 30, 40][k] });
      }
    });

    test('the tooltip is placed against the container even when the container is position: static', async ({ page }) => {
      const before = await page.evaluate(() => getComputedStyle(window.t.container).position);
      expect(before).toBe('static');
      await create(page);
      const p = (await points(page))[50]!;
      await moveTo(page, p.x, p.y);
      await log(page);
      const r = await page.evaluate(() => {
        const tip = window.t.container.querySelector<HTMLElement>('.wasmchart-tooltip')!;
        return { isContainer: tip.offsetParent === window.t.container, position: getComputedStyle(window.t.container).position };
      });
      expect(r).toEqual({ isContainer: true, position: 'relative' });
    });

    test('after a type change to a histogram the handlers follow to the new canvas', async ({ page }, testInfo) => {
      skipTypeChangeOnWebGpuCi(pkg, testInfo.project.name);
      await create(page);
      const p = (await points(page))[10]!;
      await moveTo(page, p.x, p.y);
      expect((await log(page))[0]).toMatchObject({ type: 'hover', series: 'a' });
      await clearLog(page);
      await page.evaluate(async () => {
        window.t.chart.update({
          type: 'histogram',
          data: { values: Float64Array.from({ length: 200 }, (_, i) => (i * 7) % 40) },
          bins: { thresholds: [0, 10, 20, 30, 40] },
        });
        await window.t.whenRendered();
      });
      // The old canvas is gone; the pointer is on the new one.
      expect(await page.locator('canvas').count()).toBe(1);
      const [b] = await bars(page);
      await moveTo(page, b!.x + b!.w / 2, b!.y + 2);
      const events = await log(page);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: 'hover', series: null, index: 0, items: 1 });
      expect(events[0]!.datum).toMatchObject({ x0: 0, x1: 10 });
    });

    test('histogram bins: x 15 is in [10, 20), x 30 in the last bin', async ({ page }) => {
      await create(page, {
        spec: {
          type: 'histogram',
          data: { values: [5, 12, 15, 18, 25, 30] },
          bins: { thresholds: [0, 10, 20, 30] },
        },
      });
      const bs = await bars(page);
      expect(bs).toHaveLength(3);
      // Bars run from data 0 to 30 (inset by half a pixel at both ends).
      const x0 = bs[0]!.x - 0.5;
      const x30 = bs[2]!.x + bs[2]!.w + 0.5;
      const at = (v: number) => x0 + (v / 30) * (x30 - x0);
      const y = bs[0]!.y + bs[0]!.h - 2;
      await moveTo(page, at(15), y);
      let events = await log(page);
      expect(events[0]!.datum).toMatchObject({ x0: 10, x1: 20, count: 3, value: 3 });
      await clearLog(page);
      await moveTo(page, x30, y);
      events = await log(page);
      expect(events[0]!.datum).toMatchObject({ x0: 20, x1: 30, count: 2 });
      expect(events[0]!.index).toBe(2);
    });

    test('moving inside one item fires hover once; leaving the plot fires leave once', async ({ page }) => {
      await create(page);
      const p = (await points(page))[N + 30]!;
      for (const d of [0, 1, -1, 0.5, 0]) {
        await moveTo(page, p.x + d, p.y);
        await frames(page);
      }
      let events = await log(page);
      expect(events.map((e) => e.type)).toEqual(['hover']);
      const tip = page.locator('.wasmchart-tooltip');
      await expect(tip).toBeVisible();
      // Out of the plot rect, still over the canvas, then off the canvas.
      await moveTo(page, 2, 2);
      events = await log(page);
      expect(events.map((e) => e.type)).toEqual(['hover', 'leave']);
      await expect(tip).toBeHidden();
      await page.mouse.move(700 + (await canvasBox(page)).x, 700);
      events = await log(page);
      expect(events.map((e) => e.type)).toEqual(['hover', 'leave']);
    });

    test('moving vertically between series at the same x fires hover for the new primary', async ({ page }) => {
      await create(page);
      const pts = await points(page);
      const a = pts[20]!;
      const b = pts[N + 20]!;
      test.skip(Math.abs(a.y - b.y) < 8, 'the series are too close at this x');
      await moveTo(page, a.x, a.y);
      await frames(page);
      await moveTo(page, b.x, b.y);
      const events = await log(page);
      expect(events.map((e) => [e.type, e.series])).toEqual([['hover', 'a'], ['hover', 'b']]);
    });

    test('a click fires with the hover target; a click outside the plot fires nothing', async ({ page }) => {
      await create(page);
      const p = (await points(page))[2 * N + 60]!;
      await moveTo(page, p.x, p.y);
      await page.mouse.down();
      await page.mouse.up();
      let events = await log(page);
      expect(events.map((e) => e.type)).toEqual(['hover', 'click']);
      expect(events[1]).toMatchObject({ series: 'c', index: 60, items: 3 });
      expect(events[1]!.datum).toEqual(events[0]!.datum);
      await clearLog(page);
      await moveTo(page, 2, 2);
      await page.mouse.down();
      await page.mouse.up();
      events = await log(page);
      expect(events.filter((e) => e.type === 'click')).toHaveLength(0);
    });

    test('a drag of 5 px or more is not a click', async ({ page }) => {
      await create(page);
      const p = (await points(page))[40]!;
      await moveTo(page, p.x, p.y);
      await page.mouse.down();
      await moveTo(page, p.x + 6, p.y);
      await page.mouse.up();
      expect((await log(page)).map((e) => e.type)).not.toContain('click');
    });

    test('mouse move, down and up in one frame give hover before click', async ({ page }) => {
      await create(page);
      const p = (await points(page))[N + 25]!;
      const b = await canvasBox(page);
      await page.evaluate(
        ({ x, y }) => {
          const canvas = document.querySelector('canvas')!;
          const send = (type: string) =>
            canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, isPrimary: true, button: 0, bubbles: true, pointerType: 'mouse' }));
          send('pointermove');
          send('pointerdown');
          send('pointerup');
        },
        { x: b.x + p.x, y: b.y + p.y },
      );
      const events = await log(page);
      expect(events.map((e) => e.type)).toEqual(['hover', 'click']);
      expect(events[0]).toMatchObject({ series: 'b', index: 25 });
      expect(events[1]).toMatchObject({ series: 'b', index: 25 });
    });

    test('a second touch point is ignored', async ({ page }) => {
      await create(page);
      const p = (await points(page))[40]!;
      const b = await canvasBox(page);
      await page.evaluate(
        ({ x, y }) => {
          const canvas = document.querySelector('canvas')!;
          canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, isPrimary: false, bubbles: true, pointerType: 'touch' }));
        },
        { x: b.x + p.x, y: b.y + p.y },
      );
      expect(await log(page)).toEqual([]);
    });

    test('clearHover hides the tooltip and fires nothing; the next move hovers again', async ({ page }) => {
      await create(page);
      const p = (await points(page))[40]!;
      await moveTo(page, p.x, p.y);
      await log(page);
      const tip = page.locator('.wasmchart-tooltip');
      await expect(tip).toBeVisible();
      await clearLog(page);
      await page.evaluate(async () => {
        const { clearHover } = await import(/* @vite-ignore */ '/packages/api/src/events.ts');
        clearHover(window.t.chart);
      });
      await expect(tip).toBeHidden();
      expect(await log(page)).toEqual([]);
      await moveTo(page, p.x + 0.5, p.y);
      expect((await log(page)).map((e) => e.type)).toEqual(['hover']);
      await expect(tip).toBeVisible();
    });

    test('the tooltip shows after hover, hides after leave and takes page CSS, custom properties and the dark theme', async ({ page }) => {
      await create(page);
      const p = (await points(page))[40]!;
      const tip = page.locator('.wasmchart-tooltip');
      await expect(tip).toBeHidden();
      await moveTo(page, p.x, p.y);
      await frames(page);
      await expect(tip).toBeVisible();
      expect(await tip.getAttribute('role')).toBe('tooltip');
      await expect(tip).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      // A page rule wins over the injected stylesheet.
      await page.addStyleTag({ content: '.wasmchart-tooltip{color:rgb(255,0,0)}' });
      await expect(tip).toHaveCSS('color', 'rgb(255, 0, 0)');
      // Custom properties on the container.
      await page.evaluate(() => window.t.container.style.setProperty('--wasmchart-tooltip-bg', 'rgb(0, 128, 0)'));
      await expect(tip).toHaveCSS('background-color', 'rgb(0, 128, 0)');
      await moveTo(page, 2, 2);
      await frames(page);
      await expect(tip).toBeHidden();

      // Dark theme, no custom properties.
      await page.evaluate(() => {
        window.t.container.style.removeProperty('--wasmchart-tooltip-bg');
        window.t.chart.update({ theme: 'dark' });
      });
      expect(await page.evaluate(() => window.t.container.getAttribute('data-wasmchart-theme'))).toBe('dark');
      await page.evaluate(() => window.t.whenRendered());
      const q = (await points(page))[40]!;
      await moveTo(page, q.x, q.y);
      await frames(page);
      await expect(tip).toHaveCSS('background-color', 'rgb(13, 17, 23)');
    });

    test('the line tooltip has a row per series and its x equals the tick label', async ({ page }) => {
      await create(page);
      // Row 20 sits on the x tick "20".
      const p = (await points(page))[20]!;
      await moveTo(page, p.x, p.y);
      await frames(page);
      const tip = page.locator('.wasmchart-tooltip');
      await expect(tip.locator('.wasmchart-tooltip-row')).toHaveCount(3);
      await expect(tip.locator('.wasmchart-tooltip-name')).toHaveText(['Series a', 'Series b', 'Series c']);
      const x = await tip.locator('.wasmchart-tooltip-x').textContent();
      const svg = await page.evaluate(() => window.t.svg());
      expect(svg).toContain(`>${x}</text>`);
      expect(x).toBe('20');
      const values = await tip.locator('.wasmchart-tooltip-value').allTextContents();
      expect(values.every((v) => v !== '' && !v.includes('NaN'))).toBe(true);
      const swatches = await tip.locator('.wasmchart-tooltip-swatch').evaluateAll((els) => els.map((e) => (e as HTMLElement).style.background));
      expect(new Set(swatches).size).toBe(3);
    });

    test('the histogram tooltip reads [a, b), and the last bin closes with ]', async ({ page }) => {
      await create(page, {
        spec: { type: 'histogram', data: { values: [5, 12, 15, 18, 25, 30] }, bins: { thresholds: [0, 10, 20, 30] } },
      });
      const tip = page.locator('.wasmchart-tooltip');
      const bs = await bars(page);
      const y = bs[0]!.y + bs[0]!.h - 2;
      await moveTo(page, bs[1]!.x + bs[1]!.w / 2, y);
      await frames(page);
      await expect(tip.locator('.wasmchart-tooltip-x')).toHaveText('[10, 20)');
      await expect(tip.locator('.wasmchart-tooltip-value')).toHaveText('3');
      await moveTo(page, bs[2]!.x + bs[2]!.w / 2, y);
      await frames(page);
      await expect(tip.locator('.wasmchart-tooltip-x')).toHaveText('[20, 30]');
    });

    test('a time axis formats the tooltip x like its tick label', async ({ page }) => {
      const t0 = Date.UTC(2026, 0, 1);
      const t = Array.from({ length: 5 }, (_, i) => new Date(t0 + i * 6 * 3_600_000));
      await create(page, {
        spec: {
          type: 'line',
          x: { field: 't', utc: true },
          y: { field: 'v' },
          markers: true,
          legend: false,
          series: [{ id: 'a', data: { t, v: [1, 3, 2, 4, 3] } }],
        },
      });
      const pts = await points(page);
      await moveTo(page, pts[2]!.x, pts[2]!.y);
      const events = await log(page);
      expect(events[0]!.datum!['x']).toBe(new Date(t0 + 12 * 3_600_000).toISOString());
      await expect(page.locator('.wasmchart-tooltip-x')).toHaveText('12 PM');
      const svg = await page.evaluate(() => window.t.svg());
      expect(svg).toContain('>12 PM</text>');
    });

    test('tooltip: false keeps the events and removes the tooltip; update({ tooltip: true }) brings it back', async ({ page }) => {
      await create(page, { extra: { tooltip: false } });
      const p = (await points(page))[40]!;
      await moveTo(page, p.x, p.y);
      expect((await log(page)).map((e) => e.type)).toEqual(['hover']);
      expect(await page.locator('.wasmchart-tooltip').count()).toBe(0);
      await page.evaluate(() => window.t.chart.update({ tooltip: true }));
      expect(await page.locator('.wasmchart-tooltip').count()).toBe(1);
      await expect(page.locator('.wasmchart-tooltip')).toBeHidden();
      await moveTo(page, p.x + 0.5, p.y);
      await frames(page);
      await expect(page.locator('.wasmchart-tooltip')).toBeVisible();
      await page.evaluate(() => window.t.chart.update({ tooltip: false }));
      expect(await page.locator('.wasmchart-tooltip').count()).toBe(0);
    });

    test('setData while hovered hides the tooltip and fires nothing until the next move', async ({ page }) => {
      await create(page);
      const p = (await points(page))[40]!;
      await moveTo(page, p.x, p.y);
      await log(page);
      await clearLog(page);
      await page.evaluate(() => {
        window.t.chart.setData('a', { t: Float64Array.from({ length: 100 }, (_, i) => i), ms: Float64Array.from({ length: 100 }, (_, i) => i) });
      });
      await page.evaluate(() => window.t.whenRendered());
      await expect(page.locator('.wasmchart-tooltip')).toBeHidden();
      expect(await log(page)).toEqual([]);
      const q = (await points(page))[40]!;
      await moveTo(page, q.x, q.y);
      expect((await log(page)).map((e) => e.type)).toEqual(['hover']);
    });

    test('unsubscribing stops calls; a throwing handler does not stop the others; destroy raises leave and removes the tooltip', async ({ page }) => {
      await create(page);
      await page.evaluate(() => {
        const w = window as unknown as { calls: string[]; off: () => void; errors: string[] };
        w.calls = [];
        w.errors = [];
        console.error = (...args: unknown[]) => void w.errors.push(args.map(String).join(' '));
        window.t.chart.on('hover', () => {
          throw new Error('boom');
        });
        w.off = window.t.chart.on('hover', () => w.calls.push('x'));
        window.t.chart.on('leave', (e: never) => w.calls.push(`leave:${(e as { nativeEvent: unknown }).nativeEvent === null}`));
      });
      const pts = await points(page);
      await moveTo(page, pts[10]!.x, pts[10]!.y);
      await frames(page);
      await page.evaluate(() => (window as unknown as { off: () => void }).off());
      await moveTo(page, pts[50]!.x, pts[50]!.y);
      await frames(page);
      expect(await page.evaluate(() => (window as unknown as { calls: string[] }).calls)).toEqual(['x']);
      const errors = await page.evaluate(() => (window as unknown as { errors: string[] }).errors);
      expect(errors.some((e) => e.includes('boom'))).toBe(true);
      await clearLog(page);
      await page.evaluate(() => window.t.chart.destroy());
      const r = await page.evaluate(() => ({
        calls: (window as unknown as { calls: string[] }).calls,
        log: window.t.log,
        tooltips: document.querySelectorAll('.wasmchart-tooltip').length,
        style: document.querySelectorAll('#wasmchart-tooltip-style').length,
        theme: window.t.container.getAttribute('data-wasmchart-theme'),
        position: window.t.container.style.position,
      }));
      expect(r.log).toEqual([{ type: 'leave', native: null }]);
      expect(r.calls.at(-1)).toBe('leave:true');
      expect(r).toMatchObject({ tooltips: 0, style: 1, theme: 'light', position: 'relative' });
    });

    test('on() works before the engine is ready', async ({ page }) => {
      // A fresh page whose engine is not loaded yet: `on` must not throw.
      const r = await page.evaluate(() => {
        const c = window.t.m.createChart as unknown as (el: HTMLElement, spec: object) => Chart;
        const el = document.createElement('div');
        el.style.cssText = 'width:200px;height:100px';
        document.body.appendChild(el);
        const chart = c(el, { type: 'histogram', data: { values: [1, 2, 3] } });
        const off = chart.on('hover', () => {});
        chart.on('leave', () => {});
        chart.destroy();
        return typeof off;
      });
      expect(r).toBe('function');
    });
  });
}

test.describe('touch', () => {
  test.use({ hasTouch: true });

  for (const pkg of PACKAGES) {
    test(`${pkg}: a tap gives hover then click with the same target, then leave`, async ({ page, browserName }) => {
      test.skip(browserName === 'firefox', 'Playwright has no touchscreen in Firefox');
      test.skip(pkg === 'gpu' && browserName !== 'chromium', 'the gpu package needs WebGPU or WebGL2, absent from CI runners outside chromium');
      await setup(page, pkg);
      await create(page);
      const p = (await points(page))[N + 33]!;
      const b = await canvasBox(page);
      await page.evaluate(() => {
        (window as unknown as { moves: number }).moves = 0;
        document.querySelector('canvas')!.addEventListener('pointermove', () => ((window as unknown as { moves: number }).moves += 1));
      });
      await page.touchscreen.tap(b.x + p.x, b.y + p.y);
      const events = await log(page);
      expect(events.map((e) => e.type)).toEqual(['hover', 'click', 'leave']);
      expect(events[0]).toMatchObject({ series: 'b', index: 33, native: 'touch' });
      expect(events[1]).toMatchObject({ series: 'b', index: 33, native: 'touch' });
      expect(await page.evaluate(() => (window as unknown as { moves: number }).moves)).toBe(0);
      await expect(page.locator('.wasmchart-tooltip')).toBeHidden();
    });
  }
});
