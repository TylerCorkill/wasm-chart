import { expect, test, type Page } from '@playwright/test';

// toSVG, backend, isSupported and init (WART-39) through the public API of each package, with the
// test wasm on the X15 fixture page. Run `pnpm build:wasm:test` first. FIXTURE_PAGE points the
// spec at another fixture server.
//
// Charts are 640x400 with the fixed text metrics the native snapshots use
// (`fixture_use_fixed_metrics`), so `toSVG()` can equal a committed snapshot (X16).
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const NO_WEBGPU = 'wasmchart: WebGPU is not available (init({ gpu: { backend: "webgpu" } }))';

test.use({ timezoneId: 'UTC' });

type Pkg = 'canvas' | 'gpu';
const PACKAGES: Pkg[] = ['canvas', 'gpu'];

interface PageApi {
  init(o?: object): Promise<void>;
  isSupported(): Promise<boolean>;
  createChart(el: HTMLElement, spec: object): ChartApi;
  register(...d: unknown[]): void;
  line: unknown;
  histogram: unknown;
}
interface ChartApi {
  toSVG(): string;
  backend: string | null;
  update(partial: object): void;
}
interface T {
  m: PageApi;
  /** Imports the package, inits it with the test wasm (plus `gpu`), and installs the fixed metrics. */
  open(pkg: Pkg, opts?: { gpu?: object }): Promise<void>;
  host(): HTMLElement;
  lineSpec(): object;
  histogramSpec(): object;
  whenRendered(chart: ChartApi): Promise<void>;
  snapshot(name: string): Promise<string>;
}
declare global {
  interface Window {
    t: T;
  }
}

/** Opens the fixture page and installs `window.t`; the package is only imported, not yet initialised. */
async function setup(page: Page, pkg: Pkg): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
  await page.evaluate(async (pkg) => {
    const m = (await window.fixturePage.loadPackage(pkg)) as unknown as PageApi;
    const { Gen, walk } = (await import(/* @vite-ignore */ '/tests/fixtures/gen.ts')) as typeof import('../../../tests/fixtures/gen');
    const t: T = {
      m,
      open: async (pkg, opts = {}) => {
        await m.init({ wasm: `/packages/conformance/wasm/${pkg}.test.wasm`, ...opts });
        const glue = await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`);
        glue.fixture_use_fixed_metrics(true);
        m.register(m.line, m.histogram);
      },
      host: () => {
        const el = document.createElement('div');
        el.style.cssText = 'width:640px;height:400px';
        document.body.appendChild(el);
        return el;
      },
      // `line-linear` of crates/wasmchart-render/tests/line.rs: x 0..19, three walks of one seed-42 generator.
      lineSpec: () => {
        const gen = new Gen(42);
        const x = Float64Array.from({ length: 20 }, (_, i) => i);
        return {
          type: 'line',
          curve: 'linear',
          x: { field: 'x' },
          y: { field: 'y' },
          series: ['a', 'b', 'c'].map((id) => ({ id, data: { x, y: walk(gen, 20) } })),
        };
      },
      // `histogram-count` of crates/wasmchart-render/tests/histogram.rs: 1000 normals, 20 bins.
      histogramSpec: () => {
        const gen = new Gen(42);
        const values = Float64Array.from({ length: 1000 }, () => gen.normal());
        return { type: 'histogram', data: { values }, bins: { count: 20 } };
      },
      whenRendered: (chart) =>
        (chart as unknown as Record<symbol, { whenRendered(): Promise<void> }>)[Symbol.for('wasmchart.test')]!.whenRendered(),
      snapshot: async (name) => (await fetch(`/tests/snapshots/${name}.snap.svg`)).text(),
    };
    window.t = t;
  }, pkg);
}

for (const pkg of PACKAGES) {
  test.describe(`${pkg}: toSVG, backend and isSupported`, () => {
    test.beforeEach(async ({ page, browserName }) => {
      test.skip(pkg === 'gpu' && browserName !== 'chromium', 'the gpu package needs WebGPU or WebGL2, absent from CI runners outside chromium');
      await setup(page, pkg);
    });

    for (const [name, snapshot] of [
      ['line', 'line-linear'],
      ['histogram', 'histogram-count'],
    ] as const) {
      test(`toSVG() of the ${name} spec equals ${snapshot}.snap.svg byte for byte`, async ({ page }) => {
        const { svg, expected } = await page.evaluate(
          async ({ pkg, name, snapshot }) => {
            const { t } = window;
            await t.open(pkg);
            const chart = t.m.createChart(t.host(), name === 'line' ? t.lineSpec() : t.histogramSpec());
            await t.whenRendered(chart);
            return { svg: chart.toSVG(), expected: await t.snapshot(snapshot) };
          },
          { pkg, name, snapshot },
        );
        expect(svg).toBe(expected);
      });
    }

    test('toSVG() after update({ title }) shows the title without waiting for a frame', async ({ page }) => {
      const r = await page.evaluate(async (pkg) => {
        const { t } = window;
        await t.open(pkg);
        const chart = t.m.createChart(t.host(), t.lineSpec());
        await t.whenRendered(chart);
        const before = chart.toSVG();
        chart.update({ title: 'x' });
        return { before: before.includes('>x</text>'), after: chart.toSVG().includes('>x</text>') };
      }, pkg);
      expect(r).toEqual({ before: false, after: true });
    });

    test('toSVG() before the chart is built throws; after destroy it throws the destroyed error', async ({ page }) => {
      const r = await page.evaluate(async (pkg) => {
        const { t } = window;
        await t.open(pkg);
        const chart = t.m.createChart(t.host(), t.lineSpec());
        const message = (fn: () => unknown) => {
          try {
            fn();
          } catch (err) {
            return (err as Error).message;
          }
          return undefined;
        };
        const early = { svg: message(() => chart.toSVG()), backend: chart.backend };
        await t.whenRendered(chart);
        (chart as unknown as { destroy(): void }).destroy();
        return { early, destroyed: message(() => chart.toSVG()), backend: chart.backend };
      }, pkg);
      // `createChart` returns before the first build, even with the engine loaded.
      expect(r.early).toEqual({ svg: 'wasmchart: chart is not ready', backend: null });
      expect(r.destroyed).toBe('wasmchart: chart has been destroyed');
      expect(r.backend).toBeNull();
    });

    test('backend names what draws the chart', async ({ page }, testInfo) => {
      const backend = await page.evaluate(async (pkg) => {
        const { t } = window;
        await t.open(pkg);
        const chart = t.m.createChart(t.host(), t.lineSpec());
        await t.whenRendered(chart);
        return chart.backend;
      }, pkg);
      const expected = pkg === 'canvas' ? 'canvas2d' : testInfo.project.name === 'chromium-webgpu' ? 'webgpu' : 'webgl2';
      testInfo.annotations.push({ type: 'backend', description: String(backend) });
      expect(backend).toBe(expected);
    });

    if (pkg === 'gpu') {
      test('init({ gpu: { backend: "webgl2" } }) gives webgl2 in any project', async ({ page }, testInfo) => {
        const backend = await page.evaluate(async () => {
          const { t } = window;
          await t.open('gpu', { gpu: { backend: 'webgl2' } });
          const chart = t.m.createChart(t.host(), t.lineSpec());
          await t.whenRendered(chart);
          return chart.backend;
        });
        testInfo.annotations.push({ type: 'backend', description: String(backend) });
        expect(backend).toBe('webgl2');
      });

      test('forced webgpu without an adapter rejects init, and isSupported() is then false', async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== 'chromium-webgl2', 'WebGPU exists in this project');
        const r = await page.evaluate(async () => {
          const { t } = window;
          const err = await t.open('gpu', { gpu: { backend: 'webgpu' } }).then(
            () => undefined,
            (e: Error) => e.message,
          );
          return { err, supported: await t.m.isSupported() };
        });
        expect(r).toEqual({ err: NO_WEBGPU, supported: false });
      });
    }

    test('isSupported() is true in Chromium', async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'asserted for Chromium');
      const supported = await page.evaluate(() => window.t.m.isSupported());
      expect(supported).toBe(true);
    });
  });
}
