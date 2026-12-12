import { expect, test, type Page } from '@playwright/test';

// update, setData and destroy (WART-36) through the public API of each package, with the test
// hook (X7) and the test wasm on the X15 fixture page. Run `pnpm build:wasm:test` first.
// FIXTURE_PAGE points the spec at another fixture server.
//
// Line charts come from `tests/fixtures/gen.ts` (X11): 640x400, light theme, TZ=UTC, two series
// `a` and `b` of 100 points, columns `t` and `ms`. Text is measured with the fixed metrics the
// native snapshots use (`fixture_use_fixed_metrics`), so `svg()` can equal a native snapshot.
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';

test.use({ timezoneId: 'UTC' });

type Pkg = 'canvas' | 'gpu';
const PACKAGES: Pkg[] = ['canvas', 'gpu'];

/** The page-side helpers `setup` installs as `window.t`. */
interface T {
  create(opts?: { series?: number; extra?: object; n?: number; zeroAt?: number }): unknown;
  columns(n?: number, zeroAt?: number): Record<string, Float64Array>;
  counters(chart: unknown): Counters;
  hook(chart: unknown): { counters(): Counters; whenRendered(): Promise<void>; svg(): string };
  internal(chart: unknown): { replaceSpec(spec: unknown): void; specDomHooks: ((s: unknown) => void)[] };
  errorOf(fn: () => void): { name: string; message: string; path?: string } | undefined;
  container: HTMLElement;
  spec(opts?: { series?: number; extra?: object; n?: number; zeroAt?: number }): Record<string, unknown>;
  m: Record<string, (...a: never[]) => unknown> & { init(o: object): Promise<void> };
}
interface Counters {
  parse: number;
  ingest: number;
  transform: number;
  layout: number;
  marks: number;
  render: number;
  liveHandles: number;
}

declare global {
  interface Window {
    t: T;
    __wasmchartMemory: WebAssembly.Memory;
  }
}

/** Opens the fixture page and installs `window.t` for the package. */
async function setup(page: Page, pkg: Pkg, init = true): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
  await page.evaluate(
    async ({ pkg, init }) => {
      const m = (await window.fixturePage.loadPackage(pkg)) as unknown as T['m'] & {
        register(...d: unknown[]): void;
        line: unknown;
        histogram: unknown;
        createChart(el: HTMLElement, spec: unknown): unknown;
      };
      const url = `/packages/conformance/wasm/${pkg}.test.wasm`;
      const ready = m.init({ wasm: url });
      if (init) await ready;
      const glue = await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`);
      const { Gen, walk } = (await import(/* @vite-ignore */ '/tests/fixtures/gen.ts')) as typeof import('../../../tests/fixtures/gen');
      m.register(m.line, m.histogram);
      const container = document.createElement('div');
      container.style.cssText = 'width:640px;height:400px';
      document.body.appendChild(container);
      const columns = (gen: InstanceType<typeof Gen>, n: number, zeroAt?: number) => {
        const ms = walk(gen, n);
        if (zeroAt !== undefined) ms[zeroAt] = 0;
        return { t: Float64Array.from({ length: n }, (_, i) => i), ms };
      };
      const specOf = (o: { series?: number; extra?: object; n?: number; zeroAt?: number } = {}) => {
        const gen = new Gen(42);
        const ids = ['a', 'b', 'c'].slice(0, o.series ?? 2);
        return {
          type: 'line',
          x: { field: 't' },
          y: { field: 'ms' },
          series: ids.map((id) => ({ id, data: columns(gen, o.n ?? 100, o.zeroAt) })),
          ...o.extra,
        };
      };
      const hook = (chart: unknown) => (chart as Record<symbol, never>)[Symbol.for('wasmchart.test')] as ReturnType<T['hook']>;
      const t: Partial<T> = {
        container,
        m,
        spec: specOf,
        hook,
        create: (o) => m.createChart(container, specOf(o)) as never,
        columns: (n = 100, zeroAt) => columns(new Gen(7), n, zeroAt),
        counters: (chart) => hook(chart).counters(),
        internal: (chart) => (chart as Record<symbol, never>)[Symbol.for('wasmchart.internal')],
        errorOf: (fn) => {
          try {
            fn();
          } catch (err) {
            const e = err as { name: string; message: string; path?: string };
            return { name: e.name, message: e.message, path: e.path };
          }
          return undefined;
        },
      };
      // Without `init` the glue has no instance yet; the pre-ready spec reads no SVG measures.
      if (init) glue.fixture_use_fixed_metrics(true);
      window.t = t as T;
    },
    { pkg, init },
  );
}

/** A chart on the page, drawn once. Returns nothing: use `window.t` from `evaluate`. */
async function createReady(page: Page, opts: object = {}): Promise<void> {
  await page.evaluate(async (opts) => {
    const chart = window.t.create(opts);
    (window as unknown as { chart: unknown }).chart = chart;
    await window.t.hook(chart).whenRendered();
  }, opts);
}

/** `evaluate` helper: `chart` is the page's current chart. */
type W = Window & { chart: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

for (const pkg of PACKAGES) {
  test.describe(`${pkg}: update, setData and destroy`, () => {
    test.beforeEach(async ({ page, browserName }) => {
      test.skip(pkg === 'gpu' && browserName !== 'chromium', 'the gpu package needs WebGPU or WebGL2, absent from CI runners outside chromium');
      await setup(page, pkg);
    });

    test('100 setData calls leave parse alone, raise ingest by 100 and render once', async ({ page }) => {
      await createReady(page);
      const r = await page.evaluate(async () => {
        const { chart, t } = window as unknown as W & { t: T };
        const before = t.counters(chart);
        for (let i = 0; i < 100; i++) chart.setData('a', t.columns());
        const during = t.counters(chart);
        await t.hook(chart).whenRendered();
        return { before, during, after: t.counters(chart) };
      });
      expect(r.during.parse).toBe(r.before.parse);
      expect(r.during.ingest).toBe(r.before.ingest + 100);
      expect(r.after.render).toBe(r.before.render + 1);
    });

    test('update({ title }) runs layout once; scale runs no ingest/transform; update({}) runs nothing', async ({ page }) => {
      await createReady(page);
      const r = await page.evaluate(async () => {
        const { chart, t } = window as unknown as W & { t: T };
        const hook = t.hook(chart);
        const a = t.counters(chart);
        chart.update({ title: 'x' });
        const b = t.counters(chart);
        chart.update({ y: { scale: 'log' } });
        const c = t.counters(chart);
        chart.update({});
        const d = t.counters(chart);
        await hook.whenRendered();
        const e = t.counters(chart);
        chart.update({});
        const f = t.counters(chart);
        return { a, b, c, d, e, f };
      });
      expect(r.b.layout).toBe(r.a.layout + 1);
      expect(r.b.ingest).toBe(r.a.ingest);
      expect(r.b.transform).toBe(r.a.transform);
      expect(r.b.parse).toBe(r.a.parse + 1);
      expect(r.c.ingest).toBe(r.b.ingest);
      expect(r.c.transform).toBe(r.b.transform);
      expect(r.d).toEqual(r.c);
      // The two real updates shared one frame; the empty one added none.
      expect(r.e.render).toBe(r.d.render + 1);
      expect(r.f).toEqual(r.e);
    });

    test('update({ y: { scale: "log" } }) draws the committed snapshot', async ({ page }) => {
      await createReady(page);
      const { svg, snapshot } = await page.evaluate(async () => {
        const { chart, t } = window as unknown as W & { t: T };
        chart.update({ y: { scale: 'log' } });
        await t.hook(chart).whenRendered();
        const snapshot = await (await fetch('/tests/snapshots/update_log_scale.snap.svg')).text();
        return { svg: t.hook(chart).svg(), snapshot };
      });
      expect(svg.trimEnd()).toBe(snapshot.trimEnd());
    });

    test('update({ series: [one] }) on three series leaves one series path', async ({ page }) => {
      await createReady(page, { series: 3 });
      const r = await page.evaluate(() => {
        const { chart, t } = window as unknown as W & { t: T };
        const paths = () => (t.hook(chart).svg().match(/<path /g) ?? []).length;
        const before = paths();
        const spec = t.spec({ series: 3 }) as { series: unknown[] };
        chart.update({ series: [spec.series[0]] });
        return { before, after: paths() };
      });
      expect(r).toEqual({ before: 3, after: 1 });
    });

    test('an invalid update throws ChartSpecError with the path and changes nothing', async ({ page }) => {
      await createReady(page);
      const r = await page.evaluate(() => {
        const { chart, t } = window as unknown as W & { t: T };
        const before = t.hook(chart).svg();
        const counters = t.counters(chart);
        const err = t.errorOf(() => chart.update({ y: { field: 'nope' } }));
        const hooked: unknown[] = [];
        t.internal(chart).specDomHooks.push((s) => hooked.push(s));
        t.errorOf(() => chart.update({ y: { field: 'nope' } }));
        return { err, same: before === t.hook(chart).svg(), counters: t.counters(chart), start: counters, hooked: hooked.length };
      });
      expect(r.err?.name).toBe('ChartSpecError');
      // `nope` is no column of the series' data: the error points at the data.
      expect(r.err?.path).toBe('series[0].data');
      expect(r.same).toBe(true);
      expect(r.hooked).toBe(0);
      expect(r.counters.liveHandles).toBe(r.start.liveHandles);
    });

    test('a type change builds a histogram on a new canvas; an invalid one keeps the line chart', async ({ page }) => {
      await createReady(page);
      const r = await page.evaluate(async () => {
        const { chart, t } = window as unknown as W & { t: T };
        const hook = t.hook(chart);
        const canvasOf = () => Array.from(t.container.querySelectorAll('canvas'));
        const line = hook.svg();
        const [first] = canvasOf();
        const live = hook.counters().liveHandles;
        // Invalid: no `values` column.
        const bad = t.errorOf(() => chart.update({ type: 'histogram', data: { other: Float64Array.of(1, 2, 3) } }));
        const afterBad = { svg: hook.svg() === line, canvases: canvasOf().length, same: canvasOf()[0] === first, live: hook.counters().liveHandles };
        const values = Float64Array.from({ length: 500 }, (_, i) => Math.sin(i) * 10);
        chart.update({ type: 'histogram', data: { values }, bins: { count: 10 } });
        await hook.whenRendered();
        const canvases = canvasOf();
        return {
          live,
          bad,
          afterBad,
          after: { n: canvases.length, differs: canvases[0] !== first, rects: (hook.svg().match(/<rect /g) ?? []).length, live: hook.counters().liveHandles },
        };
      });
      expect(r.bad?.name).toBe('ChartSpecError');
      expect(r.afterBad).toEqual({ svg: true, canvases: 1, same: true, live: r.live });
      expect(r.after.n).toBe(1);
      expect(r.after.differs).toBe(true);
      expect(r.after.rects).toBeGreaterThan(5);
      expect(r.after.live).toBe(r.live);
    });

    test('setData errors: length mismatch and unknown id leave the drawing alone', async ({ page }) => {
      await createReady(page);
      const r = await page.evaluate(() => {
        const { chart, t } = window as unknown as W & { t: T };
        const before = t.hook(chart).svg();
        const t100 = Float64Array.from({ length: 100 }, (_, i) => i);
        const mismatch = t.errorOf(() => chart.setData('b', { t: t100, ms: new Float64Array(99) }));
        const unknown = t.errorOf(() => chart.setData('nope', { t: t100, ms: t100 }));
        return { mismatch, unknown, same: t.hook(chart).svg() === before };
      });
      expect(r.mismatch).toMatchObject({ name: 'ChartSpecError', message: 'series[1].data.ms: length 99, expected 100' });
      expect(r.unknown).toMatchObject({ name: 'ChartSpecError', path: 'setData("nope")' });
      expect(r.same).toBe(true);
    });

    test('a histogram takes setData("data", ...)', async ({ page }) => {
      const r = await page.evaluate(async () => {
        const { t } = window as unknown as { t: T };
        const chart = (t.m.createChart as unknown as (el: HTMLElement, s: unknown) => any)(t.container, {
          type: 'histogram',
          data: { values: Float64Array.from({ length: 100 }, (_, i) => i) },
          bins: { count: 5 },
        });
        await t.hook(chart).whenRendered();
        const before = t.hook(chart).svg();
        chart.setData('data', { values: Float64Array.from({ length: 100 }, (_, i) => (i * i) % 17) });
        return { changed: t.hook(chart).svg() !== before, bad: t.errorOf(() => chart.setData('series', { values: [1] }))?.path };
      });
      expect(r).toEqual({ changed: true, bad: 'setData("series")' });
    });

    test('after destroy, update, setData and replaceSpec throw; destroy twice is fine; counters still work', async ({ page }) => {
      await createReady(page);
      const r = await page.evaluate(() => {
        const { chart, t } = window as unknown as W & { t: T };
        chart.destroy();
        const again = t.errorOf(() => chart.destroy());
        return {
          again,
          update: t.errorOf(() => chart.update({ title: 'x' }))?.message,
          setData: t.errorOf(() => chart.setData('a', t.columns()))?.message,
          replace: t.errorOf(() => t.internal(chart).replaceSpec(t.spec()))?.message,
          live: t.counters(chart).liveHandles,
          canvases: t.container.querySelectorAll('canvas').length,
        };
      });
      const message = 'wasmchart: chart has been destroyed';
      expect(r).toEqual({ again: undefined, update: message, setData: message, replace: message, live: 0, canvases: 0 });
    });

    test('onSpecDomChange hooks run after every successful call and never after a throw', async ({ page }) => {
      await createReady(page);
      const r = await page.evaluate(async () => {
        const { chart, t } = window as unknown as W & { t: T };
        let calls = 0;
        t.internal(chart).specDomHooks.push(() => calls++);
        const seen: number[] = [];
        chart.update({ title: 'x' });
        seen.push(calls);
        chart.update({ tooltip: false });
        seen.push(calls);
        t.errorOf(() => chart.update({ y: { field: 'nope' } }));
        seen.push(calls);
        chart.setData('a', t.columns());
        seen.push(calls);
        chart.update({ type: 'histogram', data: { values: Float64Array.of(1, 2, 3, 4) } });
        seen.push(calls);
        return seen;
      });
      expect(r).toEqual([1, 2, 2, 3, 4]);
    });

    test('update({ y: { scale: "log" } }) on data with a 0 logs the W010 warning once', async ({ page }) => {
      const warnings: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'warning' && m.text().includes('W010')) warnings.push(m.text());
      });
      await createReady(page, { zeroAt: 10 });
      await page.evaluate(() => {
        const { chart } = window as unknown as W;
        chart.update({ y: { scale: 'log' } });
        chart.update({ title: 'again' });
        chart.update({ y: { scale: 'linear' } });
        chart.update({ y: { scale: 'log' } });
      });
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('values ≤ 0 on a log axis');
    });

    test('replaceSpec without `curve` draws the linear curve; an equal spec changes no counter', async ({ page }) => {
      const r = await page.evaluate(async () => {
        const { t } = window as unknown as { t: T };
        const create = t.m.createChart as unknown as (el: HTMLElement, s: unknown) => unknown;
        const stepped = t.spec({ extra: { curve: 'step' } });
        const chart = create(t.container, stepped) as { destroy(): void };
        const hook = t.hook(chart);
        await hook.whenRendered();
        const step = hook.svg();
        const before = hook.counters();
        const { curve: _curve, ...plain } = stepped as { curve: string };
        t.internal(chart).replaceSpec(plain);
        await hook.whenRendered();
        const linear = hook.svg();
        const mid = hook.counters();
        t.internal(chart).replaceSpec({ ...plain });
        await hook.whenRendered();
        const equal = hook.counters();
        chart.destroy();
        // A fresh linear chart for comparison.
        const ref = create(t.container, t.spec()) as { destroy(): void };
        await t.hook(ref).whenRendered();
        const reference = t.hook(ref).svg();
        return { step: step !== linear, linear: linear === reference, equal: JSON.stringify(equal) === JSON.stringify(mid), ran: mid.marks > before.marks };
      });
      expect(r).toEqual({ step: true, linear: true, equal: true, ran: true });
    });
  });

  test.describe(`${pkg}: before the engine is ready`, () => {
    test('setData with an unknown id throws synchronously', async ({ page, browserName }) => {
      test.skip(pkg === 'gpu' && browserName !== 'chromium', 'no GPU backend outside chromium');
      await setup(page, pkg, false);
      const r = await page.evaluate(async () => {
        const { t } = window as unknown as { t: T };
        const chart = t.create() as { setData(id: string, c: unknown): void; update(p: unknown): void };
        const err = t.errorOf(() => chart.setData('nope', t.columns()));
        // Content is only stored; the first build runs it.
        chart.update({ title: 'early' });
        chart.setData('a', t.columns());
        await t.hook(chart).whenRendered();
        return { err, svgHasTitle: t.hook(chart).svg().includes('early') };
      });
      expect(r.err).toMatchObject({ name: 'ChartSpecError', path: 'setData("nope")' });
      expect(r.svgHasTitle).toBe(true);
    });
  });

  test.describe(`${pkg}: leaks`, () => {
    // Set before the test starts: creating the browser context counts toward the timeout.
    test.describe.configure({ timeout: 600_000 });

    test(`${pkg}: 1,000 create/destroy cycles leak no handle, wasm memory or JS heap`, async ({ page, browserName }, testInfo) => {
      test.skip(browserName !== 'chromium', 'reads the JS heap through CDP');
      test.skip(
        !['chromium-webgpu', 'chromium-webgl2'].includes(testInfo.project.name),
        'runs in the chromium projects of T1',
      );
      await setup(page, pkg);
      const client = await page.context().newCDPSession(page);
      const heap = async () => {
        await client.send('HeapProfiler.collectGarbage');
        const { usedSize } = (await client.send('Runtime.getHeapUsage')) as { usedSize: number };
        return usedSize;
      };
      const cycles = (n: number) =>
        page.evaluate(async (n) => {
          const { t } = window as unknown as { t: T };
          let last: Counters | undefined;
          for (let i = 0; i < n; i++) {
            const chart = t.create() as { destroy(): void };
            await t.hook(chart).whenRendered();
            chart.destroy();
            last = t.counters(chart);
          }
          return last;
        }, n);

      const first = await cycles(100);
      const heapBefore = await heap();
      const memBefore = await page.evaluate(() => window.__wasmchartMemory.buffer.byteLength);
      const last = await cycles(1000);
      const heapAfter = await heap();
      const memAfter = await page.evaluate(() => window.__wasmchartMemory.buffer.byteLength);

      expect(last?.liveHandles).toBe(0);
      // Every cycle drew once (the loop did run).
      expect((last?.render ?? 0) - (first?.render ?? 0)).toBe(1000);
      expect(memAfter).toBe(memBefore);
      expect(heapAfter - heapBefore).toBeLessThan(1024 * 1024);
    });
  });
}
