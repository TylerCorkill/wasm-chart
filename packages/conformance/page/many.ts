// The many-charts page (WART-26, on the X15 fixture page): `?count=N` GPU charts, each rendering
// tests/fixtures/empty-axes.scene.json into its own canvas at the scene's own size (never scaled
// or cropped), created concurrently through the raw `fixture_render_gpu` export of gpu.test.wasm.
// `?backend=webgl2` forces WebGL2; otherwise the backend preference is 'auto'.
//
// Interface for specs and the perf script: `document.body.dataset.backend` ('webgpu' | 'webgl2')
// once the first render is done, `window.__manyReady` (resolves after the concurrent first render)
// and `window.__many` (`frame()`, `timings()`, `pixel()`, `canvases`).

interface Glue {
  default(init: { module_or_path: string }): Promise<unknown>;
  set_gpu_backend_pref(pref: string): void;
  fixture_render_gpu(canvas: HTMLCanvasElement, json: string, w: number, h: number, dpr: number): Promise<void>;
  fixture_gpu_stats(): { backend: 'webgpu' | 'webgl2' } | null;
  fixture_gpu_timings(): Float64Array;
  fixture_gpu_read_pixels(canvas: HTMLCanvasElement): Promise<{ width: number; height: number; data: Uint8Array }>;
}

interface Many {
  count: number;
  canvases: HTMLCanvasElement[];
  /** Re-renders every chart one after another; resolves when the last one is done. */
  frame(): Promise<void>;
  /** CPU ms of each chart's last render (render and, on WebGL2, both bitmap transfers). */
  timings(): number[];
  /** RGBA at backing pixel (x, y) of chart `i`, copied out by the GPU (WebGPU charts only). */
  pixel(i: number, x: number, y: number): Promise<number[]>;
}

declare global {
  interface Window {
    __manyReady: Promise<void>;
    __many: Many;
  }
}

const params = new URLSearchParams(location.search);
const count = Math.max(1, Number(params.get('count') ?? '30') || 30);
const backend = params.get('backend') === 'webgl2' ? 'webgl2' : 'auto';

window.__manyReady = (async () => {
  const glue = (await import(/* @vite-ignore */ '/packages/conformance/wasm/gpu.test.js')) as unknown as Glue;
  await glue.default({ module_or_path: '/packages/conformance/wasm/gpu.test.wasm' });
  glue.set_gpu_backend_pref(backend);

  const json = await (await fetch('/tests/fixtures/empty-axes.scene.json')).text();
  const { w, h } = (JSON.parse(json) as { size: { w: number; h: number } }).size;
  const dpr = window.devicePixelRatio;

  const canvases: HTMLCanvasElement[] = [];
  for (let i = 0; i < count; i++) {
    const canvas = document.createElement('canvas');
    canvas.id = `chart-${i}`;
    canvas.style.cssText = `display:block;width:${w}px;height:${h}px`;
    document.body.append(canvas);
    canvases.push(canvas);
  }
  const renderOne = (c: HTMLCanvasElement) => glue.fixture_render_gpu(c, json, w, h, dpr);

  window.__many = {
    count,
    canvases,
    async frame() {
      for (const c of canvases) {
        try {
          await renderOne(c);
        } catch (e) {
          // The CI runner's software WebGPU destroys the device shortly after the first frame, and
          // a renderer on a lost device rejects (and still records its timing for the skipped
          // frame). Frames here only collect timings, so that rejection is not a failure.
          if (!String((e as Error).message).includes('the gpu device was lost')) throw e;
        }
      }
    },
    timings: () => Array.from(glue.fixture_gpu_timings()),
    async pixel(i, x, y) {
      const { width, data } = await glue.fixture_gpu_read_pixels(canvases[i]);
      const o = (y * width + x) * 4;
      return [data[o], data[o + 1], data[o + 2], data[o + 3]];
    },
  };

  // The first frame: every chart at once, so they race for the one shared device.
  await Promise.all(canvases.map(renderOne));
  document.body.dataset.backend = glue.fixture_gpu_stats()!.backend;
})();
