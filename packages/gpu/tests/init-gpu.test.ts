import { afterEach, describe, expect, test, vi } from 'vitest';
import { createLoader } from '@wasmchart/api';
import { wrapGpuInit } from '../src/gpu-init';

// The smallest valid wasm module: magic + version.
const EMPTY_WASM = () => new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]).buffer;

function setup() {
  const glue = { default: vi.fn(async () => undefined), set_gpu_backend_pref: vi.fn(), text_measure_invalidate: vi.fn() };
  const loader = createLoader({ defaultWasmUrl: () => new URL('https://example.invalid/gpu.wasm'), glue });
  // load() without a prior init({ wasm }) fetches the default URL; serve the empty module.
  vi.stubGlobal('fetch', async () => new Response(EMPTY_WASM(), { headers: { 'content-type': 'application/wasm' } }));
  return { glue, gpu: wrapGpuInit(loader) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const TOO_LATE = 'wasmchart: init({ gpu }) must be called before the first chart or init() call';

describe('init({ gpu: { backend } })', () => {
  test('an invalid backend rejects with a TypeError', async () => {
    const { gpu } = setup();
    // @ts-expect-error: not a valid backend
    const p = gpu.init({ gpu: { backend: 'metal' } });
    await expect(p).rejects.toThrow(TypeError);
    await expect(p).rejects.toThrow('wasmchart: init({ gpu: { backend } }) must be "auto", "webgpu" or "webgl2"');
  });

  test('the stored backend reaches Rust exactly once, after the first load', async () => {
    const { glue, gpu } = setup();
    await gpu.init({ wasm: EMPTY_WASM(), gpu: { backend: 'webgl2' } });
    await gpu.load();
    await gpu.load();
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledTimes(1);
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledWith('webgl2');
  });

  test('with no gpu option, Rust gets "auto" once', async () => {
    const { glue, gpu } = setup();
    await gpu.init({ wasm: EMPTY_WASM() });
    await gpu.load();
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledTimes(1);
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledWith('auto');
  });

  test('init({ gpu }) after load() has started rejects and leaves the stored value', async () => {
    const { glue, gpu } = setup();
    const loading = gpu.load();
    await expect(gpu.init({ gpu: { backend: 'webgpu' } })).rejects.toThrow(TOO_LATE);
    await loading;
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledTimes(1);
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledWith('auto');
  });

  test('init({ gpu }) then init() keeps the stored value and does not reject', async () => {
    const { glue, gpu } = setup();
    await gpu.init({ wasm: EMPTY_WASM(), gpu: { backend: 'webgl2' } });
    await expect(gpu.init()).resolves.toBeUndefined();
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledTimes(1);
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledWith('webgl2');
  });

  test('init() then init({ gpu }) rejects as too late', async () => {
    const { gpu } = setup();
    await gpu.init({ wasm: EMPTY_WASM() });
    await expect(gpu.init({ gpu: { backend: 'webgl2' } })).rejects.toThrow(TOO_LATE);
    await expect(gpu.init({ gpu: { backend: 'webgl2' } })).rejects.toBeInstanceOf(Error);
  });
});
