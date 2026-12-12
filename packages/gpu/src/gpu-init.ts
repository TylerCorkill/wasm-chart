import type { Glue, InitOptions as ApiInitOptions, Loader } from '@wasmchart/api';

export type GpuBackend = 'auto' | 'webgpu' | 'webgl2';

/** Options for `init()` in @wasmchart/gpu: the shared options plus the GPU backend (A4). */
export type InitOptions = ApiInitOptions & {
  gpu?: {
    /** `'auto'` (default): WebGPU when available, else WebGL2. Forcing `'webgpu'` without it fails chart creation. */
    backend?: GpuBackend;
  };
};

type GpuGlue = Glue & { set_gpu_backend_pref(pref: string): void };

const BACKENDS: readonly string[] = ['auto', 'webgpu', 'webgl2'];
const INVALID_BACKEND = 'wasmchart: init({ gpu: { backend } }) must be "auto", "webgpu" or "webgl2"';
const TOO_LATE = 'wasmchart: init({ gpu }) must be called before the first chart or init() call';

/**
 * Wraps the shared loader with the gpu package's `init({ gpu: { backend } })`. The backend is
 * stored here and handed to Rust once, right after the engine first loads (X18).
 */
export function wrapGpuInit<E extends GpuGlue>(
  loader: Loader<E>,
): { init(options?: InitOptions): Promise<void>; load(): Promise<E> } {
  let backend: GpuBackend = 'auto';
  let started = false;
  let prefSent = false;

  function load(): Promise<E> {
    started = true;
    return loader.load().then((glue) => {
      if (!prefSent) {
        glue.set_gpu_backend_pref(backend);
        prefSent = true;
      }
      return glue;
    });
  }

  function init(options?: InitOptions): Promise<void> {
    const { gpu, ...rest } = options ?? {};
    if (gpu !== undefined) {
      const wanted = gpu?.backend;
      if (wanted !== undefined && !BACKENDS.includes(wanted)) {
        return Promise.reject(new TypeError(INVALID_BACKEND));
      }
      if (started) return Promise.reject(new Error(TOO_LATE));
      if (wanted !== undefined) backend = wanted;
    }
    started = true;
    return loader.init(rest).then(() => load().then(() => undefined));
  }

  return { init, load };
}
