import { expect, test } from './fixtures';

// The no-WebGPU lane (WART-51, T1): `chromium-webgl2` launches with `--disable-features=WebGPU`, so
// the gpu package must fall back to WebGL2. Each test opens a fresh X15 fixture page. Run
// `pnpm build:wasm:test` first. FIXTURE_PAGE points the spec at another fixture server.
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-webgl2', 'no-WebGPU lane only (chromium-webgl2), WART-51');
});

const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const WASM = '/packages/conformance/wasm/gpu.test.wasm';

interface GpuApi {
  init(o?: object): Promise<void>;
  isSupported(): Promise<boolean>;
  createChart(el: HTMLElement, spec: object): { backend: string | null };
  register(...d: unknown[]): void;
  line: unknown;
}

test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.project.name !== 'chromium-webgl2') return;
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
});

test('navigator.gpu is absent or has no adapter', async ({ page }) => {
  const none = await page.evaluate(async () => {
    const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return gpu === undefined || (await gpu.requestAdapter()) === null;
  });
  expect(none).toBe(true);
});

test('init() draws a gpu line chart with webgl2, and isSupported() is true', async ({ page }) => {
  const r = await page.evaluate(
    async ({ wasm }) => {
      const m = (await window.fixturePage.loadPackage('gpu')) as unknown as GpuApi;
      await m.init({ wasm });
      m.register(m.line);
      const host = document.createElement('div');
      host.style.cssText = 'width:480px;height:300px';
      document.body.appendChild(host);
      const chart = m.createChart(host, {
        type: 'line',
        x: { field: 'x' },
        y: { field: 'y' },
        series: [{ id: 'a', data: { x: [0, 1, 2, 3], y: [1, 3, 2, 4] } }],
      });
      await (chart as unknown as Record<symbol, { whenRendered(): Promise<void> }>)[Symbol.for('wasmchart.test')]!.whenRendered();
      return { backend: chart.backend, supported: await m.isSupported() };
    },
    { wasm: WASM },
  );
  expect(r).toEqual({ backend: 'webgl2', supported: true });
});

test('init({ gpu: { backend: "webgl2" } }) leaves isSupported() true', async ({ page }) => {
  const supported = await page.evaluate(
    async ({ wasm }) => {
      const m = (await window.fixturePage.loadPackage('gpu')) as unknown as GpuApi;
      await m.init({ wasm, gpu: { backend: 'webgl2' } });
      return m.isSupported();
    },
    { wasm: WASM },
  );
  expect(supported).toBe(true);
});

test('init({ gpu: { backend: "webgpu" } }) rejects, and isSupported() is then false', async ({ page }) => {
  const r = await page.evaluate(
    async ({ wasm }) => {
      const m = (await window.fixturePage.loadPackage('gpu')) as unknown as GpuApi;
      const rejected = await m.init({ wasm, gpu: { backend: 'webgpu' } }).then(
        () => false,
        () => true,
      );
      return { rejected, supported: await m.isSupported() };
    },
    { wasm: WASM },
  );
  expect(r).toEqual({ rejected: true, supported: false });
});
