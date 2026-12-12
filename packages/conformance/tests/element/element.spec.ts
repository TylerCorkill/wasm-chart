import { expect, test, type Page } from '@playwright/test';
import { screenshotCentrePixel } from '../../../../tests/browser/helpers/pixels';

// The `<wasm-chart>` element (WART-42) through each package's `/element` entry, imported from
// source on the X15 fixture page with the test wasm (X7). Run `pnpm build:wasm:test` first.
// FIXTURE_PAGE points the spec at another fixture server. Counter-based tests run in the
// Chromium projects only; the gpu package needs WebGPU or WebGL2, which CI has in Chromium only.
const BASE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const PAGE = new URL('packages/conformance/page/element.html', BASE).href;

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
  liveHandles: number;
}
type Spec = Record<string, unknown>;
interface El extends HTMLElement {
  spec: Spec | null;
  data: Record<string, unknown> | null;
  readonly chart: object | null;
}

/** The page-side helpers `setup` installs as `window.t`. */
interface T {
  /** A new `<wasm-chart style="height:320px">` appended to the page. */
  make(): El;
  hook(el: El): { counters(): Counters; whenRendered(): Promise<void>; svg(): string };
  /** Awaits the first frame of `el`'s chart. */
  ready(el: El): Promise<void>;
  /** `after - before` for each counter, around `fn`, once the chart has rendered. */
  delta(el: El, fn: () => void): Promise<Counters>;
  errorOf(fn: () => void): { name: string; path?: string } | undefined;
  line(extra?: Spec): Spec;
  /** Columns for series `a`, of the given seed (new typed arrays each call). */
  cols(seed?: number): { t: Float64Array; ms: Float64Array };
  hist(extra?: Spec): Spec;
  /** A structurally equal copy that shares every data instance. */
  copy(spec: Spec): Spec;
  m: { createChart: unknown };
  logs: string[];
}

declare global {
  interface Window {
    t: T;
    elementPage: { setup(pkg: string, o?: { define?: boolean; fixedMetrics?: boolean }): Promise<Record<string, unknown>> };
  }
}

async function setup(page: Page, pkg: Pkg, define = true): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'elementPage' in window && 'fixturePage' in window);
  await page.evaluate(
    async ({ pkg, define }) => {
      const m = await window.elementPage.setup(pkg, { define });
      const { Gen, walk } = (await import(/* @vite-ignore */ '/tests/fixtures/gen.ts')) as typeof import('../../../../tests/fixtures/gen');
      const host = document.getElementById('host')!;
      const hook = (el: El) => (el.chart as unknown as Record<symbol, never>)[Symbol.for('wasmchart.test')] as ReturnType<T['hook']>;
      // Fixed data, made once: the same instances back every spec of the test.
      const cols = (seed = 7) => {
        const gen = new Gen(seed);
        const ms = walk(gen, 100).map((v) => 100 + Math.abs(v));
        return { t: Float64Array.from({ length: 100 }, (_, i) => i), ms };
      };
      const lineData = { a: cols(1), b: cols(2) };
      const histData = (() => {
        const gen = new Gen(42);
        return { values: Float64Array.from({ length: 1000 }, () => gen.normal()) };
      })();
      window.t = {
        make() {
          const el = document.createElement('wasm-chart') as unknown as El;
          el.style.cssText = 'height:320px';
          host.appendChild(el);
          return el;
        },
        hook,
        ready: (el) => hook(el).whenRendered(),
        async delta(el, fn) {
          const before = hook(el).counters();
          fn();
          await hook(el).whenRendered();
          const after = hook(el).counters();
          return Object.fromEntries(Object.keys(after).map((k) => [k, (after as never)[k] - (before as never)[k]])) as unknown as Counters;
        },
        errorOf(fn) {
          try {
            fn();
          } catch (err) {
            return { name: (err as Error).name, path: (err as { path?: string }).path };
          }
          return undefined;
        },
        line: (extra = {}) => ({
          type: 'line',
          x: { field: 't' },
          y: { field: 'ms' },
          markers: true,
          legend: false,
          series: [
            { id: 'a', data: lineData.a },
            { id: 'b', data: lineData.b },
          ],
          ...extra,
        }),
        cols,
        hist: (extra = {}) => ({ type: 'histogram', data: histData, ...extra }),
        copy: (spec) =>
          ({
            ...spec,
            ...(Array.isArray(spec['series']) ? { series: spec['series'].map((s: object) => ({ ...s })) } : {}),
            ...(spec['data'] ? { data: { ...(spec['data'] as object) } } : {}),
          }) as never,
        m: m as never,
        logs: [],
      };
      for (const level of ['warn', 'error'] as const) {
        const original = console[level].bind(console);
        console[level] = (...args: unknown[]) => {
          window.t.logs.push(args.map(String).join(' '));
          original(...args);
        };
      }
    },
    { pkg, define },
  );
}

/** Whether pixel reads are meaningful: the CI runner's software WebGPU canvas reads blank. */
function blankOnCi(pkg: Pkg, project: string): boolean {
  return pkg === 'gpu' && project === 'chromium-webgpu' && !!process.env.CI;
}

for (const pkg of PACKAGES) {
  test.describe(`${pkg}: <wasm-chart>`, () => {
    test.beforeEach(({ browserName }) => {
      test.skip(pkg === 'gpu' && browserName !== 'chromium', 'the gpu package needs WebGPU or WebGL2, absent from CI runners outside chromium');
    });

    test('a histogram spec draws', async ({ page }, testInfo) => {
      await setup(page, pkg);
      await page.evaluate(async () => {
        const el = window.t.make();
        el.id = 'el';
        el.spec = window.t.hist();
        await window.t.ready(el);
      });
      if (blankOnCi(pkg, testInfo.project.name)) {
        testInfo.annotations.push({ type: 'skipped-pixels', description: 'WebGPU canvas readback is blank on the CI runner' });
        return;
      }
      const [r, g, b] = await screenshotCentrePixel(page, '#el');
      expect([r, g, b]).not.toEqual([255, 255, 255]);
    });

    test('has the layout style and no shadow root or host label', async ({ page }) => {
      await setup(page, pkg);
      const info = await page.evaluate(async () => {
        const el = window.t.make();
        el.spec = window.t.hist();
        await window.t.ready(el);
        const cs = getComputedStyle(el);
        return {
          display: cs.display,
          position: cs.position,
          shadow: el.shadowRoot !== null,
          role: el.getAttribute('role'),
          label: el.getAttribute('aria-label'),
          canvasRole: el.querySelector('canvas')!.getAttribute('role'),
          style: document.head.querySelectorAll('style[data-wasmchart-element="wasm-chart"]').length,
        };
      });
      expect(info).toEqual({ display: 'block', position: 'relative', shadow: false, role: null, label: null, canvasRole: 'img', style: 1 });
    });

    test('el.remove() frees the handle and re-appending recreates the chart', async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'counters');
      await setup(page, pkg);
      const out = await page.evaluate(async () => {
        const one = window.t.make();
        const two = window.t.make();
        one.spec = window.t.hist();
        two.spec = window.t.hist();
        await window.t.ready(one);
        await window.t.ready(two);
        const first = one.chart;
        const live = window.t.hook(two).counters().liveHandles;
        one.remove();
        const afterRemove = window.t.hook(two).counters().liveHandles;
        const detached = one.chart;
        document.getElementById('host')!.appendChild(one);
        await window.t.ready(one);
        const recreated = one.chart !== null && one.chart !== first;
        return { live, afterRemove, detached, recreated, again: window.t.hook(two).counters().liveHandles };
      });
      expect(out.afterRemove).toBe(out.live - 1);
      expect(out.detached).toBeNull();
      expect(out.recreated).toBe(true);
      expect(out.again).toBe(out.live);
    });

    test('a spec set before the element is defined is applied after the upgrade', async ({ page }) => {
      await setup(page, pkg, false);
      const out = await page.evaluate(async (pkg) => {
        const el = document.createElement('wasm-chart') as unknown as El;
        el.style.cssText = 'height:320px';
        document.getElementById('host')!.appendChild(el);
        const spec = window.t.hist();
        const data = { data: { values: new Float64Array([1, 2, 3]) } };
        el.spec = spec;
        el.data = data as never;
        const before = el.chart;
        await import(/* @vite-ignore */ `/packages/${pkg}/src/element.ts`);
        await window.t.ready(el);
        return { before, same: el.spec === spec, drawn: el.querySelectorAll('canvas').length, chart: el.chart !== null };
      }, pkg);
      expect(out).toEqual({ before: undefined, same: true, drawn: 1, chart: true });
    });

    test('hover, leave and click fire bubbling chart-* events with the handle detail', async ({ page }) => {
      await setup(page, pkg);
      await page.evaluate(async () => {
        const el = window.t.make();
        el.id = 'el';
        el.spec = window.t.line();
        await window.t.ready(el);
        const log: { type: string; index?: number; target: string }[] = [];
        for (const type of ['chart-hover', 'chart-leave', 'chart-click']) {
          document.addEventListener(type, (e) => {
            const d = (e as CustomEvent).detail as { index?: number };
            log.push({ type, index: d?.index, target: (e.target as Element).tagName.toLowerCase() });
          });
        }
        (window as unknown as { log: typeof log }).log = log;
      });
      const svg = await page.evaluate(() => window.t.hook(document.getElementById('el') as never).svg());
      const pts = [...svg.matchAll(/<circle cx="(-?[\d.]+)" cy="(-?[\d.]+)" r="3"/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
      expect(pts.length).toBe(200);
      const p = pts[40]!;
      const box = (await page.locator('#el canvas').boundingBox())!;
      await page.mouse.move(box.x + p.x, box.y + p.y);
      await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      await page.mouse.click(box.x + p.x, box.y + p.y);
      await page.mouse.move(box.x + box.width + 40, box.y + box.height + 40);
      await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      const log = await page.evaluate(() => (window as unknown as { log: { type: string; index?: number; target: string }[] }).log);
      expect(log.find((e) => e.type === 'chart-hover')).toMatchObject({ index: 40, target: 'wasm-chart' });
      expect(log.find((e) => e.type === 'chart-click')).toMatchObject({ index: 40, target: 'wasm-chart' });
      expect(log.some((e) => e.type === 'chart-leave')).toBe(true);
    });

    test.describe('spec and data semantics', () => {
      test.beforeEach(({ browserName }) => {
        test.skip(browserName !== 'chromium', 'counters');
      });

      test('el.data leaves parse unchanged', async ({ page }) => {
        await setup(page, pkg);
        const d = await page.evaluate(async () => {
          const el = window.t.make();
          el.spec = window.t.line();
          await window.t.ready(el);
          const cols = window.t.cols(9);
          return window.t.delta(el, () => (el.data = { a: cols }));
        });
        expect(d.parse).toBe(0);
        expect(d.ingest).toBe(1);
      });

      test('an invalid spec on a built element throws and leaves the chart as it was', async ({ page }) => {
        await setup(page, pkg);
        const out = await page.evaluate(async () => {
          const el = window.t.make();
          const spec = window.t.line();
          el.spec = spec;
          await window.t.ready(el);
          const chart = el.chart;
          const svg = window.t.hook(el).svg();
          const err = window.t.errorOf(() => (el.spec = window.t.line({ x: { field: 'nope' } })));
          const unregistered = window.t.errorOf(() => (el.spec = { type: 'nope' } as never));
          return { err, unregistered, same: el.chart === chart, svg: window.t.hook(el).svg() === svg, spec: el.spec === spec };
        });
        expect(out.err?.name).toBe('ChartSpecError');
        expect(out.unregistered?.name).toBe('ChartSpecError');
        expect(out.same && out.svg && out.spec).toBe(true);
      });

      test('an invalid spec before the first build does not throw or recreate; an unregistered type throws in both states', async ({ page }) => {
        await setup(page, pkg);
        const out = await page.evaluate(async () => {
          const el = window.t.make();
          el.spec = window.t.hist();
          const chart = el.chart;
          // Not built yet: the pending spec is only stored.
          const invalid = window.t.errorOf(() => (el.spec = window.t.line({ x: { field: 'nope' } })));
          const unregisteredBefore = window.t.errorOf(() => (el.spec = { type: 'nope' } as never));
          const same = el.chart === chart;
          await window.t.ready(el).catch(() => undefined);
          const unregisteredAfter = window.t.errorOf(() => (el.spec = { type: 'nope' } as never));
          // Disconnected: stored only; the error surfaces at connect.
          el.remove();
          const stored = window.t.errorOf(() => (el.spec = { type: 'nope' } as never));
          const connect = window.t.errorOf(() => document.getElementById('host')!.appendChild(el));
          return { invalid, unregisteredBefore, same, unregisteredAfter, stored, connect, chart: el.chart };
        });
        expect(out.invalid).toBeUndefined();
        expect(out.same).toBe(true);
        expect(out.unregisteredBefore?.name).toBe('ChartSpecError');
        expect(out.unregisteredAfter?.name).toBe('ChartSpecError');
        expect(out.stored).toBeUndefined();
        expect(out.chart).toBeNull();
      });

      test('setting a spec replaces the whole spec', async ({ page }) => {
        await setup(page, pkg);
        const out = await page.evaluate(async () => {
          const el = window.t.make();
          const ref = window.t.make();
          const plain = window.t.line();
          ref.spec = plain;
          el.spec = window.t.line({ curve: 'step' });
          await window.t.ready(ref);
          await window.t.ready(el);
          const stepped = window.t.hook(el).svg();
          el.spec = plain;
          await window.t.ready(el);
          return { stepped, after: window.t.hook(el).svg(), ref: window.t.hook(ref).svg() };
        });
        expect(out.after).toBe(out.ref);
        expect(out.after).not.toBe(out.stepped);
      });

      test('a structurally equal spec changes no counter', async ({ page }) => {
        await setup(page, pkg);
        const d = await page.evaluate(async () => {
          const el = window.t.make();
          const spec = window.t.line();
          el.spec = spec;
          await window.t.ready(el);
          return window.t.delta(el, () => (el.spec = window.t.copy(spec)));
        });
        expect(d).toEqual({ parse: 0, ingest: 0, transform: 0, layout: 0, marks: 0, render: 0, liveHandles: 0 });
      });

      test('only the earliest affected stage re-runs', async ({ page }) => {
        await setup(page, pkg);
        const out = await page.evaluate(async () => {
          const make = async (spec: Spec) => {
            const el = window.t.make();
            el.spec = spec;
            await window.t.ready(el);
            return el;
          };
          const lineEl = await make(window.t.line());
          const lineSpec = lineEl.spec!;
          const lineTitle = await window.t.delta(lineEl, () => (lineEl.spec = { ...lineSpec, title: 'Title' }));
          const lineScale = await window.t.delta(lineEl, () => (lineEl.spec = { ...lineSpec, title: 'Title', y: { field: 'ms', scale: 'log' } }));
          const histEl = await make(window.t.hist());
          const histSpec = histEl.spec!;
          const histTitle = await window.t.delta(histEl, () => (histEl.spec = { ...histSpec, title: 'Title' }));
          const histBins = await window.t.delta(histEl, () => (histEl.spec = { ...histSpec, title: 'Title', bins: { count: 7 } }));
          return { lineTitle, lineScale, histTitle, histBins };
        });
        expect(out.lineTitle).toMatchObject({ layout: 1, ingest: 0, transform: 0 });
        expect(out.lineScale).toMatchObject({ ingest: 0, transform: 0 });
        expect(out.histTitle).toMatchObject({ layout: 1, ingest: 0, transform: 0 });
        expect(out.histBins).toMatchObject({ transform: 1, ingest: 0 });
      });

      test('el.data with an unknown id throws and changes nothing', async ({ page }) => {
        await setup(page, pkg);
        const out = await page.evaluate(async () => {
          const el = window.t.make();
          el.spec = window.t.line();
          await window.t.ready(el);
          const first = { a: window.t.cols(3) };
          el.data = first;
          await window.t.ready(el);
          const svg = window.t.hook(el).svg();
          const cols = window.t.cols(4);
          const err = window.t.errorOf(() => (el.data = { a: cols, nope: cols }));
          await window.t.ready(el);
          return { err, same: el.data === first, svg: window.t.hook(el).svg() === svg };
        });
        expect(out.err?.name).toBe('ChartSpecError');
        expect(out.same).toBe(true);
        expect(out.svg).toBe(true);
      });

      test('remembered data for an id the new type lacks is skipped without an error', async ({ page }) => {
        await setup(page, pkg);
        const out = await page.evaluate(async () => {
          const el = window.t.make();
          el.spec = window.t.line();
          await window.t.ready(el);
          el.data = { a: window.t.cols(5) };
          await window.t.ready(el);
          const err = window.t.errorOf(() => (el.spec = window.t.hist()));
          await window.t.ready(el);
          return { err, type: (el.spec as Spec).type, errors: window.t.logs.filter((l) => l.includes('wasmchart')) };
        });
        expect(out.err).toBeUndefined();
        expect(out.type).toBe('histogram');
        expect(out.errors).toEqual([]);
      });

      test('data is compared by identity', async ({ page }) => {
        await setup(page, pkg);
        const out = await page.evaluate(async () => {
          const el = window.t.make();
          const spec = window.t.line();
          el.spec = spec;
          await window.t.ready(el);
          const a = (spec['series'] as { data: { t: Float64Array; ms: Float64Array } }[])[0]!.data;
          const same = await window.t.delta(el, () => (el.spec = window.t.copy(spec)));
          const equalContents = await window.t.delta(el, () => {
            const next = window.t.copy(spec);
            (next['series'] as { data: unknown }[])[0]!.data = { t: a.t, ms: Float64Array.from(a.ms) };
            el.spec = next;
          });
          // In-place mutation is not seen: the same instance stays the same.
          const current = el.spec!;
          const series0 = (current['series'] as { data: { ms: Float64Array } }[])[0]!.data;
          series0.ms[0] = 12345;
          const mutated = await window.t.delta(el, () => (el.spec = window.t.copy(current)));
          return { same, equalContents, mutated };
        });
        expect(out.same.ingest).toBe(0);
        expect(out.equalContents.ingest).toBe(1);
        expect(out.mutated.ingest).toBe(0);
      });

      test('el.data survives spec replacement unless the new spec carries data for the id', async ({ page }) => {
        await setup(page, pkg);
        const out = await page.evaluate(async () => {
          const el = window.t.make();
          const base = window.t.line();
          el.spec = base;
          await window.t.ready(el);
          const cols2 = window.t.cols(11);
          el.data = { a: cols2 };
          await window.t.ready(el);
          // The same chart built from the start with cols2 as the spec's own data.
          const ref = window.t.make();
          const series = (base['series'] as { id: string; data: unknown }[]).map((s) => (s.id === 'a' ? { ...s, data: cols2 } : s));
          ref.spec = { ...base, series };
          await window.t.ready(ref);
          const want = window.t.hook(ref).svg();

          // (a) A new spec whose `a` has no data keeps cols2, with no ingest.
          const bare = (base['series'] as { id: string; data: unknown }[]).map((s) => (s.id === 'a' ? { id: 'a' } : s));
          const a = await window.t.delta(el, () => (el.spec = { ...base, title: undefined, series: bare }));
          const keeps = window.t.hook(el).svg() === want;

          // (b) A spec carrying new `a` data draws it; a later spec without it uses the defaults.
          const cols3 = window.t.cols(12);
          const carrying = (base['series'] as { id: string; data: unknown }[]).map((s) => (s.id === 'a' ? { ...s, data: cols3 } : s));
          await window.t.delta(el, () => (el.spec = { ...base, series: carrying }));
          const ref3 = window.t.make();
          ref3.spec = { ...base, series: carrying };
          await window.t.ready(ref3);
          const draws = window.t.hook(el).svg() === window.t.hook(ref3).svg();
          // The entry was dropped: nothing is injected into `a` any more, so the spec is taken as it is.
          const afterDrop = window.t.errorOf(() => (el.spec = { ...base, series: bare }))?.name ?? null;
          return { ingest: a.ingest, keeps, draws, afterDrop };
        });
        expect(out.ingest).toBe(0);
        expect(out.keeps).toBe(true);
        expect(out.draws).toBe(true);
        expect(out.afterDrop).toBe('ChartSpecError');
      });

      test('the caller\'s spec object is never changed', async ({ page }) => {
        await setup(page, pkg);
        const out = await page.evaluate(async () => {
          const el = window.t.make();
          el.data = { a: window.t.cols(2) };
          const spec = window.t.line({ series: [{ id: 'a' }, { id: 'b', data: window.t.cols(3) }] });
          const series = spec['series'];
          const first = (series as object[])[0];
          el.spec = spec;
          await window.t.ready(el);
          return { same: spec['series'] === series, first: (series as object[])[0] === first, noData: !('data' in first!), getter: el.spec === spec };
        });
        expect(out).toEqual({ same: true, first: true, noData: true, getter: true });
      });
    });
  });
}

test.describe('one page, both packages', () => {
  test('the second package warns W060 once and defineElement under another name works', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the gpu package needs WebGPU or WebGL2, absent from CI runners outside chromium');
    await page.goto(PAGE);
    await page.waitForFunction(() => 'elementPage' in window && 'fixturePage' in window);
    const out = await page.evaluate(async () => {
      const warns: string[] = [];
      const original = console.warn.bind(console);
      console.warn = (...args: unknown[]) => {
        warns.push(args.map(String).join(' '));
        original(...args);
      };
      // Dynamic imports of both element entries, then `init` per package with its test wasm.
      await import(/* @vite-ignore */ '/packages/canvas/src/element.ts');
      await import(/* @vite-ignore */ '/packages/gpu/src/element.ts');
      await import(/* @vite-ignore */ '/packages/canvas/src/element.ts');
      const afterEntries = warns.filter((w) => w.includes('W060')).length;
      const canvas = await window.fixturePage.loadPackage('canvas');
      const gpu = (await import(/* @vite-ignore */ '/packages/gpu/src/index.ts')) as typeof canvas;
      await canvas.init({ wasm: '/packages/conformance/wasm/canvas.test.wasm' });
      canvas.register(canvas.histogram);
      const el = document.createElement('wasm-chart') as unknown as El;
      el.style.cssText = 'height:320px';
      document.body.appendChild(el);
      el.spec = { type: 'histogram', data: { values: new Float64Array([1, 2, 2, 3]) } };
      const first = el.chart !== null;
      (gpu as unknown as { defineElement(name: string): void }).defineElement('wasm-chart-gpu');
      const defined = customElements.get('wasm-chart-gpu') !== undefined;
      return { afterEntries, first, defined, w060: warns.filter((w) => w.includes('W060')) };
    });
    expect(out.afterEntries).toBe(1);
    expect(out.w060).toHaveLength(1);
    expect(out.w060[0]).toContain('[wasmchart W060] wasm-chart is already defined');
    expect(out.first).toBe(true);
    expect(out.defined).toBe(true);
  });

  test('loading the same package entry twice logs nothing', async ({ page }) => {
    await page.goto(PAGE);
    await page.waitForFunction(() => 'elementPage' in window);
    const warns = await page.evaluate(async () => {
      const warns: string[] = [];
      console.warn = (...args: unknown[]) => void warns.push(args.map(String).join(' '));
      await import(/* @vite-ignore */ '/packages/canvas/src/element.ts');
      await import(/* @vite-ignore */ '/packages/canvas/src/element.ts?again');
      const main = (await import(/* @vite-ignore */ '/packages/canvas/src/index.ts')) as { defineElement(): void };
      main.defineElement();
      return warns;
    });
    expect(warns).toEqual([]);
  });
});
