// The shared half of `isSupported()` and `init()` (WART-39).
import { hooks } from './hooks';
import type { Glue, InitOptions, Loader } from './loader';
import { setWarningsEnabled } from './warn';

/** @internal `true` when a 2D context can be made on a throwaway canvas. Never throws. */
export function probeCanvas2d(): boolean {
  try {
    return document.createElement('canvas').getContext('2d') !== null;
  } catch {
    return false;
  }
}

/** @internal `true` when a WebGL2 context can be made; the context is released afterwards. Never throws. */
export function probeWebGl2(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl === null) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** @internal `true` when `navigator.gpu.requestAdapter()` gives an adapter. Never throws. */
export async function probeWebGpuAdapter(): Promise<boolean> {
  try {
    const gpu = (globalThis.navigator as { gpu?: { requestAdapter(): Promise<unknown> } } | undefined)?.gpu;
    return gpu !== undefined && (await gpu.requestAdapter()) != null;
  } catch {
    return false;
  }
}

/**
 * Whether charts can be drawn here: needs a DOM and WebAssembly, then the package's own probe
 * (canvas: a 2D context; gpu: WebGPU or WebGL2, as `init({ gpu })` allows). Never throws, never
 * loads the engine, and is not remembered.
 */
export async function isSupported(): Promise<boolean> {
  try {
    if (typeof document === 'undefined' || typeof WebAssembly !== 'object') return false;
    return (await hooks.probe()) === true;
  } catch {
    return false;
  }
}

/**
 * @internal Builds a package's `init` around its loader. In order: `warnings`; the `gpu` hook
 * (validates, stores, warns, all synchronously, before any loading); loading with the remaining
 * options; the hook's after-load step.
 */
export function createInit<E extends Glue>(
  loader: Pick<Loader<E>, 'init'>,
  initGpu?: (gpu: InitOptions['gpu']) => (() => Promise<void>) | void,
): (options?: InitOptions) => Promise<void> {
  return function init(options?: InitOptions): Promise<void> {
    return (async () => {
      const { gpu, warnings, ...rest } = options ?? {};
      if (warnings === true || warnings === false) setWarningsEnabled(warnings);
      const after = (initGpu ?? hooks.initGpu)(gpu);
      await loader.init(rest);
      await after?.();
    })();
  };
}
