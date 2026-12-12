import {
  createInit,
  probeWebGl2,
  probeWebGpuAdapter,
  warnPage,
  type Glue,
  type InitOptions,
  type Loader,
} from '@wasmchart/api';

export type GpuBackend = 'auto' | 'webgpu' | 'webgl2';

type GpuGlue = Glue & { set_gpu_backend_pref(pref: string): void };

const BACKENDS: readonly string[] = ['auto', 'webgpu', 'webgl2'];
const INVALID_BACKEND = 'wasmchart: gpu.backend must be "auto", "webgpu" or "webgl2"';
const NO_WEBGPU = 'wasmchart: WebGPU is not available (init({ gpu: { backend: "webgpu" } }))';
const TOO_LATE = 'init({ gpu }) must be called before the first chart';

/**
 * Wraps the shared loader with the gpu package's `init({ gpu: { backend } })` (A4, X18). The
 * backend is stored here; the engine gets it when it first loads, and again when a later `init`
 * changes it after that. Once the first chart has its device (`markAcquired`) the value is final.
 */
export function wrapGpuInit<E extends GpuGlue>(
  loader: Loader<E>,
): {
  init(options?: InitOptions): Promise<void>;
  load(): Promise<E>;
  /** The `init({ gpu })` step: see `createInit`. */
  initGpu(gpu: InitOptions['gpu']): (() => Promise<void>) | void;
  /** Called once the page's first device or context exists; from then on `init({ gpu })` is ignored. */
  markAcquired(): void;
  /** `isSupported()` for this package, by the stored backend. */
  probe(): Promise<boolean>;
} {
  let backend: GpuBackend = 'auto';
  let acquired = false;
  /** The glue, once the first load has finished and the preference went to Rust. */
  let sent: E | undefined;

  function load(): Promise<E> {
    return loader.load().then((glue) => {
      if (sent === undefined) {
        glue.set_gpu_backend_pref(backend);
        sent = glue;
      }
      return glue;
    });
  }

  function initGpu(gpu: InitOptions['gpu']): (() => Promise<void>) | void {
    if (gpu !== undefined) {
      const wanted = gpu?.backend;
      if (wanted !== undefined && !BACKENDS.includes(wanted)) throw new TypeError(INVALID_BACKEND);
      if (acquired) {
        warnPage('W041', TOO_LATE);
      } else {
        backend = wanted ?? 'auto';
        // Loading has finished: Rust has the old value, give it the new one before it is read.
        sent?.set_gpu_backend_pref(backend);
      }
    }
    // A forced WebGPU checks for an adapter on every call, so a page without one fails here.
    if (backend === 'webgpu') {
      return async () => {
        if (!(await probeWebGpuAdapter())) throw new Error(NO_WEBGPU);
      };
    }
    return undefined;
  }

  const init = createInit<E>({ init: (rest) => loader.init(rest).then(() => load().then(() => undefined)) }, initGpu);

  async function probe(): Promise<boolean> {
    if (backend === 'webgl2') return probeWebGl2();
    if (await probeWebGpuAdapter()) return true;
    return backend === 'auto' && probeWebGl2();
  }

  return {
    init,
    load,
    initGpu,
    markAcquired: () => {
      acquired = true;
    },
    probe,
  };
}
