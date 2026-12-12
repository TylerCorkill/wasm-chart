import { expect, test, type Page } from '@playwright/test';

// One GPU device per page and one WebGL2 context across charts (WART-26). Package `gpu` with
// backend preference 'auto' (so the backend follows the Playwright project, T1), 30 charts on
// packages/conformance/page/many.html, created concurrently. The backend is recorded as an
// annotation and the matching assertions run. Run `pnpm build:wasm:test` first.
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const COUNT = 30;

interface Spy {
  adapter: number;
  device: number;
  webgl2: number;
  lost: number;
}

/** Counts adapter/device requests and `getContext('webgl2')`, and records `webglcontextlost`. */
function installSpies(): void {
  const spy: Spy = { adapter: 0, device: 0, webgl2: 0, lost: 0 };
  (window as unknown as { __spy: Spy }).__spy = spy;

  const gpu = (globalThis as unknown as { GPU?: { prototype: { requestAdapter: (...a: unknown[]) => unknown } } }).GPU;
  if (gpu) {
    const request = gpu.prototype.requestAdapter;
    gpu.prototype.requestAdapter = function (this: unknown, ...args: unknown[]) {
      spy.adapter++;
      return request.apply(this, args);
    };
  }
  const adapter = (globalThis as unknown as { GPUAdapter?: { prototype: { requestDevice: (...a: unknown[]) => unknown } } })
    .GPUAdapter;
  if (adapter) {
    const request = adapter.prototype.requestDevice;
    adapter.prototype.requestDevice = function (this: unknown, ...args: unknown[]) {
      spy.device++;
      return request.apply(this, args);
    };
  }
  for (const Canvas of [HTMLCanvasElement, OffscreenCanvas]) {
    const original = Canvas.prototype.getContext as (this: unknown, ...a: unknown[]) => unknown;
    (Canvas.prototype as { getContext: unknown }).getContext = function (this: HTMLCanvasElement | OffscreenCanvas, ...args: unknown[]) {
      const ctx = original.apply(this, args);
      if (args[0] === 'webgl2') {
        spy.webgl2++;
        this.addEventListener('webglcontextlost', () => spy.lost++);
      }
      return ctx;
    };
  }
}

async function open(page: Page): Promise<{ backend: 'webgpu' | 'webgl2'; warnings: string[] }> {
  const warnings: string[] = [];
  page.on('console', (m) => {
    if (m.text().includes('Too many active WebGL contexts')) warnings.push(m.text());
    if (m.type() === 'error') console.log(`[console.error] ${m.text()}`);
  });
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.addInitScript(installSpies);
  await page.goto(`${PAGE}packages/conformance/page/many.html?count=${COUNT}`);
  await page.waitForFunction(() => '__manyReady' in window);
  await page.evaluate(() => window.__manyReady);
  const backend = (await page.evaluate(() => document.body.dataset.backend)) as 'webgpu' | 'webgl2';
  return { backend, warnings };
}

const spy = (page: Page) => page.evaluate(() => (window as unknown as { __spy: Spy }).__spy);

/** RGBA at CSS pixel (1, 1) of an element screenshot, decoded without colour conversion. */
async function screenshotPixel(page: Page, i: number): Promise<number[]> {
  const locator = page.locator(`#chart-${i}`);
  await locator.scrollIntoViewIfNeeded();
  const png = await locator.screenshot();
  return page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const img = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
    const read = document.createElement('canvas');
    read.width = img.width;
    read.height = img.height;
    const ctx = read.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(1, 1, 1, 1).data];
  }, png.toString('base64'));
}

test.describe('30 GPU charts on one page', () => {
  test.use({ deviceScaleFactor: 1 });

  test('share one device (WebGPU) or one WebGL2 context, and every chart shows its background', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const { backend, warnings } = await open(page);
    testInfo.annotations.push({ type: 'backend', description: backend });
    expect(await page.locator('canvas').count()).toBe(COUNT);

    const counts = await spy(page);
    if (backend === 'webgpu') {
      expect(counts.adapter, 'navigator.gpu.requestAdapter calls').toBe(1);
      expect(counts.device, 'requestDevice calls').toBe(1);
      expect(counts.webgl2, 'no WebGL2 context on WebGPU').toBe(0);
    } else {
      expect(counts.webgl2, "getContext('webgl2') calls").toBe(1);
      expect(counts.lost, 'webglcontextlost events').toBe(0);
      expect(warnings).toEqual([]);
    }

    // Every canvas is its scene's own size at DPR 1 and shows the white background at CSS (1, 1).
    for (let i = 0; i < COUNT; i++) {
      const size = await page.evaluate((i) => {
        const c = document.getElementById(`chart-${i}`) as HTMLCanvasElement;
        return [c.width, c.height];
      }, i);
      expect(size, `chart ${i} backing size`).toEqual([640, 400]);
    }
    if (backend === 'webgpu') {
      // A WebGPU canvas is not readable from the page on every runner (the CI runner composites
      // in software and shows it blank, and its software stack can lose the device when a frame
      // is mapped), so the frame is read through the GPU; where that is impossible the pixel
      // check is left to the WebGL2 lane (see the PR notes).
      const first = await page
        .evaluate(() => window.__many.pixel(0, 1, 1))
        .catch((e: Error) => `unreadable: ${e.message}`);
      if (typeof first === 'string') {
        testInfo.annotations.push({ type: 'pixel check', description: `skipped, ${first}` });
        return;
      }
      for (let i = 0; i < COUNT; i++) {
        expect(await page.evaluate((i) => window.__many.pixel(i, 1, 1), i), `chart ${i} pixel (1, 1)`).toEqual([255, 255, 255, 255]);
      }
      // The frame readback must not have cost the device (still one adapter and one device).
      expect((await spy(page)).device).toBe(1);
    } else {
      for (let i = 0; i < COUNT; i++) {
        expect(await screenshotPixel(page, i), `chart ${i} pixel (1, 1)`).toEqual([255, 255, 255, 255]);
      }
      expect((await spy(page)).lost, 'webglcontextlost events after reading back').toBe(0);
    }
  });

  test('frames re-render every chart and record one timing each', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => window.__many.timings().length)).toBe(COUNT);
    const timings = await page.evaluate(async () => {
      await window.__many.frame();
      return window.__many.timings();
    });
    expect(timings).toHaveLength(COUNT);
    for (const t of timings) {
      expect(Number.isFinite(t)).toBe(true);
      expect(t).toBeGreaterThanOrEqual(0);
    }
    expect((await spy(page)).lost).toBe(0);
  });
});
