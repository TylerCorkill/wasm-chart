// The perf page (WART-32). Query:
//   ?case=line-10k-first|line-1m-redraw&package=canvas|gpu&backend=webgpu|webgl2&dpr=1|2
// Runs the case 3 times to warm up, then 20 timed runs, and sets `window.__perfResults` (ms).
// A case that cannot run here sets `window.__perfResults.unavailable` (for example no WebGPU
// adapter); any other failure sets `window.__perfError`.
//
// It calls the `fixture_bench_*` exports of the test wasm (X15): each returns one run's time,
// read with `performance.now()` inside the wasm. Wasm load and GPU device creation happen once
// per page and are not timed (D9). WART-35 adds its cases here.
import { Gen, walk } from '../../../tests/fixtures/gen';

type Case = 'line-10k-first' | 'line-1m-redraw';
type Pkg = 'canvas' | 'gpu';

interface Glue {
  default(init: { module_or_path: string }): Promise<unknown>;
  set_gpu_backend_pref?(backend: string): void;
  fixture_bench_line_first_draw(canvas: HTMLCanvasElement, x: Float64Array, y: Float64Array, dpr: number): Promise<number>;
  fixture_bench_line_redraw(canvas: HTMLCanvasElement, x: Float64Array, y: Float64Array, dpr: number): Promise<number>;
}

interface Results {
  case: string;
  package: string;
  backend: string;
  dpr: number;
  runs: number[];
  median: number;
  p90: number;
  min: number;
  max: number;
  userAgent: string;
  adapterInfo: Record<string, string> | string | null;
}

declare global {
  interface Window {
    __perfResults?: Results | { case: string; package: string; backend: string; dpr: number; unavailable: string; userAgent: string };
    __perfError?: string;
  }
}

const WARMUP = 3;
const RUNS = 20;
const CSS_W = 800;
const CSS_H = 400;
const SIZES: Record<Case, number> = { 'line-10k-first': 10_000, 'line-1m-redraw': 1_000_000 };

const glues = import.meta.glob<Glue>('../../../packages/conformance/wasm/*.test.js');
const wasms = import.meta.glob<string>('../../../packages/conformance/wasm/*.test.wasm', { query: '?url', import: 'default' });

const status = document.getElementById('status') as HTMLElement;
const host = document.getElementById('host') as HTMLElement;

const sorted = (a: number[]) => [...a].sort((x, y) => x - y);

function median(a: number[]): number {
  const s = sorted(a);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Nearest-rank 90th percentile. */
function p90(a: number[]): number {
  const s = sorted(a);
  return s[Math.ceil(0.9 * s.length) - 1];
}

/** WebGL2's `UNMASKED_RENDERER_WEBGL` if exposed, else null. */
function webgl2Renderer(): string | null {
  const gl = document.createElement('canvas').getContext('webgl2');
  const ext = gl?.getExtension('WEBGL_debug_renderer_info');
  return gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : null;
}

async function webgpuAdapter(): Promise<GPUAdapter | null> {
  const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
  if (!gpu) return null;
  return gpu.requestAdapter().catch(() => null);
}

function plainInfo(info: GPUAdapterInfo | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ['vendor', 'architecture', 'device', 'description'] as const) out[k] = String(info?.[k] ?? '');
  return out;
}

async function main() {
  const q = new URLSearchParams(location.search);
  const kase = q.get('case') as Case;
  const pkg = q.get('package') as Pkg;
  const backend = q.get('backend') ?? 'webgpu';
  const dpr = Number(q.get('dpr') ?? '1');
  if (!(kase in SIZES) || (pkg !== 'canvas' && pkg !== 'gpu') || !(dpr > 0)) {
    throw new Error(`bad query: ${location.search}`);
  }
  if (kase === 'line-1m-redraw' && pkg !== 'gpu') throw new Error('line-1m-redraw is a gpu case');
  const resolvedBackend = pkg === 'canvas' ? 'canvas2d' : backend;
  const head = { case: kase, package: pkg, backend: resolvedBackend, dpr, userAgent: navigator.userAgent };

  let adapterInfo: Results['adapterInfo'] = null;
  if (pkg === 'gpu' && backend === 'webgpu') {
    const adapter = await webgpuAdapter();
    if (!adapter) {
      window.__perfResults = { ...head, unavailable: 'no WebGPU adapter' };
      status.textContent = 'unavailable: no WebGPU adapter';
      return;
    }
    adapterInfo = plainInfo(adapter.info);
  }

  const key = `../../../packages/conformance/wasm/${pkg}.test`;
  const glue = await glues[`${key}.js`]();
  await glue.default({ module_or_path: await wasms[`${key}.wasm`]() });
  if (pkg === 'gpu') glue.set_gpu_backend_pref?.(backend);
  await document.fonts.ready;

  const n = SIZES[kase];
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = i;
  const y = walk(new Gen(42), n);
  const fn = kase === 'line-10k-first' ? glue.fixture_bench_line_first_draw : glue.fixture_bench_line_redraw;

  // `?warmup=&runs=` override the 3 + 20 (CI's software GPU cannot do 23 runs of 1M points).
  const warmup = Number(q.get('warmup') ?? WARMUP);
  const total = warmup + Number(q.get('runs') ?? RUNS);
  const runs: number[] = [];
  for (let i = 0; i < total; i++) {
    status.textContent = `${kase} ${pkg} ${resolvedBackend} dpr${dpr}: run ${i + 1}/${total}`;
    // A fresh canvas per run; its backing store is sized by the export, not by the display.
    const canvas = document.createElement('canvas');
    canvas.style.width = `${CSS_W}px`;
    canvas.style.height = `${CSS_H}px`;
    host.append(canvas);
    const ms = await fn(canvas, x, y, dpr);
    canvas.remove();
    if (i >= warmup) runs.push(ms);
  }

  if (pkg === 'gpu' && backend === 'webgl2') adapterInfo = webgl2Renderer();
  window.__perfResults = {
    ...head,
    runs,
    median: median(runs),
    p90: p90(runs),
    min: Math.min(...runs),
    max: Math.max(...runs),
    adapterInfo,
  };
  status.textContent = `${kase} ${pkg} ${resolvedBackend} dpr${dpr}: median ${median(runs).toFixed(2)} ms`;
}

main().catch((e: unknown) => {
  window.__perfError = e instanceof Error ? e.message : String(e);
  status.textContent = `error: ${window.__perfError}`;
});
