// The test-chart page (WART-28, on the X15 fixture page): draws the `dummy` chart through the
// public API of a package imported from source, with that package's test wasm (X7).
//
// Query: `pkg=canvas|gpu` (default canvas), `gpuBackend=auto|webgpu|webgl2` (gpu only),
// `spec=<JSON>` (default `{"type":"dummy","value":1}`).
//
// `#status` reads `package: <pkg> · backend: <canvas2d|webgpu|webgl2|pending>`. `window.testChart`
// resolves `ready` once `createChart` returned (or `error` holds what it threw); `#spec-error`
// shows an `init` rejection and `#status` then stays `backend: pending`.

import type { ChartSpec } from '../../api/src/index.ts';

interface Pkg {
  init(options?: { wasm?: string; gpu?: { backend?: string } }): Promise<void>;
  createChart(el: HTMLElement, spec: ChartSpec): object;
  register(...defs: unknown[]): void;
  defineChart(
    type: string,
    getBuild: (wasm: Record<string, unknown>) => unknown,
    options: { a11yName: string },
  ): unknown;
}

declare global {
  interface Window {
    testChart: { ready: Promise<void>; error?: string };
  }
}

const params = new URLSearchParams(location.search);
const pkgName = params.get('pkg') === 'gpu' ? 'gpu' : 'canvas';
const spec = JSON.parse(params.get('spec') ?? '{"type":"dummy","value":1}') as unknown as ChartSpec;
const status = document.getElementById('status')!;
const container = document.getElementById('chart')!;
const specError = document.getElementById('spec-error')!;

function setStatus(backend: string): void {
  status.textContent = `package: ${pkgName} · backend: ${backend}`;
}

window.testChart = {
  ready: (async () => {
    const pkg = (await (pkgName === 'gpu'
      ? import('../../gpu/src/index.ts')
      : import('../../canvas/src/index.ts'))) as unknown as Pkg;
    try {
      await pkg.init({
        wasm: `/packages/conformance/wasm/${pkgName}.test.wasm`,
        ...(pkgName === 'gpu' ? { gpu: { backend: params.get('gpuBackend') ?? 'auto' } } : {}),
      });
    } catch (err) {
      // A forced `webgpu` without an adapter rejects here (WART-39): show it and stay pending.
      const message = err instanceof Error ? err.message : String(err);
      specError.textContent = message;
      window.testChart.error = message;
      setStatus('pending');
      return;
    }
    pkg.register(
      pkg.defineChart('dummy', (w) => w.dummy_build, { a11yName: 'Dummy chart' }),
    );
    setStatus(pkgName === 'gpu' ? 'pending' : 'canvas2d');
    try {
      pkg.createChart(container, spec);
    } catch (err) {
      window.testChart.error = err instanceof Error ? err.message : String(err);
      return;
    }
    const canvas = container.querySelector('canvas');
    if (pkgName === 'gpu' && canvas) {
      const watch = new MutationObserver(() => {
        const backend = canvas.dataset.wasmchartBackend;
        if (backend) setStatus(backend);
      });
      watch.observe(canvas, { attributes: true, attributeFilter: ['data-wasmchart-backend'] });
    }
  })(),
};
