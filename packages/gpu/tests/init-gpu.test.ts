// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// The smallest valid wasm module: magic + version.
const EMPTY_WASM = () => new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]).buffer;

const INVALID = 'wasmchart: gpu.backend must be "auto", "webgpu" or "webgl2"';
const NO_WEBGPU = 'wasmchart: WebGPU is not available (init({ gpu: { backend: "webgpu" } }))';
const W041 = '[wasmchart W041] init({ gpu }) must be called before the first chart';

let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  warnSpy.mockRestore();
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** Fresh modules (the warning dedup and the registered hooks are per module instance). */
async function setup() {
  vi.resetModules();
  const api = await import('@wasmchart/api');
  const { wrapGpuInit } = await import('../src/gpu-init');
  const glue = { default: vi.fn(async () => undefined), set_gpu_backend_pref: vi.fn(), text_measure_invalidate: vi.fn() };
  const loader = api.createLoader({ defaultWasmUrl: () => new URL('https://example.invalid/gpu.wasm'), glue });
  // load() without a prior init({ wasm }) fetches the default URL; serve the empty module.
  vi.stubGlobal('fetch', async () => new Response(EMPTY_WASM(), { headers: { 'content-type': 'application/wasm' } }));
  const gpu = wrapGpuInit(loader);
  api.registerHooks({ onAcquired: gpu.markAcquired, probe: gpu.probe, initGpu: gpu.initGpu });
  return { api, glue, gpu };
}

/** A first chart on a fake handle: its build makes the page's backend known (the "acquired" path). */
async function fakeFirstChart(api: Awaited<ReturnType<typeof setup>>['api'], gpu: Awaited<ReturnType<typeof setup>>['gpu']) {
  api.register(api.defineChart('fake', () => () => undefined, { a11yName: 'Fake' }));
  const handle = {
    set_size: () => undefined,
    resize: () => undefined,
    set_datasets: () => undefined,
    warnings: () => [],
    render: () => undefined,
    to_svg: () => '<svg/>',
    free: () => undefined,
    backend: () => 'webgl2',
  };
  const createChart = api.createChartFactory({
    loader: { init: gpu.init, load: gpu.load },
    makeHandle: async () => handle as never,
  });
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: 100 });
  Object.defineProperty(el, 'clientHeight', { value: 100 });
  const chart = createChart(el, { type: 'fake' } as never);
  await vi.waitFor(() => expect(chart.backend).toBe('webgl2'));
  return chart;
}

describe('init({ gpu: { backend } })', () => {
  test('an invalid backend rejects with a TypeError', async () => {
    const { gpu } = await setup();
    // @ts-expect-error: not a valid backend
    const p = gpu.init({ gpu: { backend: 'metal' } });
    await expect(p).rejects.toThrow(TypeError);
    await expect(p).rejects.toThrow(INVALID);
  });

  test('"bogus" rejects with the invalid-backend message, warnings already applied', async () => {
    const { gpu } = await setup();
    // @ts-expect-error: not a valid backend
    await expect(gpu.init({ warnings: false, gpu: { backend: 'bogus' } })).rejects.toThrow(INVALID);
    const { warnPage } = await import('@wasmchart/api');
    warnPage('W999', 'x');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('the stored backend reaches Rust exactly once, after the first load', async () => {
    const { glue, gpu } = await setup();
    await gpu.init({ wasm: EMPTY_WASM(), gpu: { backend: 'webgl2' } });
    await gpu.load();
    await gpu.load();
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledTimes(1);
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledWith('webgl2');
  });

  test('with no gpu option, Rust gets "auto" once', async () => {
    const { glue, gpu } = await setup();
    await gpu.init({ wasm: EMPTY_WASM() });
    await gpu.load();
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledTimes(1);
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledWith('auto');
  });

  test('init({ gpu }) after load() has started is accepted: the new value wins', async () => {
    const { glue, gpu } = await setup();
    const loading = gpu.load();
    await gpu.init({ gpu: { backend: 'webgl2' } });
    await loading;
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledTimes(1);
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledWith('webgl2');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('init({ gpu }) after loading finished sends the new value to Rust again', async () => {
    const { glue, gpu } = await setup();
    await gpu.init({ wasm: EMPTY_WASM() });
    await gpu.init({ gpu: { backend: 'webgl2' } });
    expect(glue.set_gpu_backend_pref.mock.calls.map((c) => c[0])).toEqual(['auto', 'webgl2']);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('init({ gpu }) then init() keeps the stored value and does not reject', async () => {
    const { glue, gpu } = await setup();
    await gpu.init({ wasm: EMPTY_WASM(), gpu: { backend: 'webgl2' } });
    await expect(gpu.init()).resolves.toBeUndefined();
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledTimes(1);
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledWith('webgl2');
  });

  test('after the first chart acquired its device, init({ gpu }) warns W041 once and changes nothing', async () => {
    const { api, glue, gpu } = await setup();
    await gpu.init({ wasm: EMPTY_WASM() });
    await fakeFirstChart(api, gpu);
    await gpu.init({ gpu: { backend: 'webgl2' } });
    await gpu.init({ gpu: { backend: 'webgl2' } });
    expect(warnSpy.mock.calls).toEqual([[W041]]);
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledTimes(1);
    expect(glue.set_gpu_backend_pref).toHaveBeenCalledWith('auto');
    // The stored value is unchanged: a forced webgpu would have probed for an adapter.
    expect(await gpu.probe()).toBe(false);
  });
});

describe('forced "webgpu"', () => {
  test('init rejects without an adapter, and probes again on every call', async () => {
    const { gpu } = await setup();
    const requestAdapter = vi.fn(async () => null);
    vi.stubGlobal('navigator', { gpu: { requestAdapter } });
    await expect(gpu.init({ wasm: EMPTY_WASM(), gpu: { backend: 'webgpu' } })).rejects.toThrow(NO_WEBGPU);
    await expect(gpu.init()).rejects.toThrow(NO_WEBGPU);
    expect(requestAdapter).toHaveBeenCalledTimes(2);
  });

  test('a requestAdapter() that throws gives the same rejection', async () => {
    const { gpu } = await setup();
    vi.stubGlobal('navigator', {
      gpu: {
        requestAdapter: async () => {
          throw new Error('boom');
        },
      },
    });
    await expect(gpu.init({ wasm: EMPTY_WASM(), gpu: { backend: 'webgpu' } })).rejects.toThrow(NO_WEBGPU);
  });

  test('with no navigator.gpu it rejects too; with an adapter it resolves', async () => {
    const { gpu } = await setup();
    vi.stubGlobal('navigator', {});
    await expect(gpu.init({ wasm: EMPTY_WASM(), gpu: { backend: 'webgpu' } })).rejects.toThrow(NO_WEBGPU);
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({}) } });
    await expect(gpu.init()).resolves.toBeUndefined();
  });

  test('"auto" and "webgl2" do not ask for an adapter', async () => {
    const { gpu } = await setup();
    const requestAdapter = vi.fn(async () => null);
    vi.stubGlobal('navigator', { gpu: { requestAdapter } });
    await gpu.init({ wasm: EMPTY_WASM(), gpu: { backend: 'auto' } });
    await gpu.init({ gpu: { backend: 'webgl2' } });
    expect(requestAdapter).not.toHaveBeenCalled();
  });
});

describe('isSupported()', () => {
  function stubWebGl2(ok: boolean) {
    const lose = vi.fn();
    const getContext = vi.fn((kind: string) =>
      kind === 'webgl2' && ok ? { getExtension: () => ({ loseContext: lose }) } : null,
    );
    vi.spyOn(document, 'createElement').mockImplementation(() => ({ getContext }) as never);
    return { lose, getContext };
  }

  test('auto: an adapter is enough, else WebGL2, and the probe context is released', async () => {
    const { api } = await setup();
    const gl = stubWebGl2(true);
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({}) } });
    expect(await api.isSupported()).toBe(true);
    expect(gl.getContext).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => null } });
    expect(await api.isSupported()).toBe(true);
    expect(gl.lose).toHaveBeenCalledTimes(1);
    vi.stubGlobal('navigator', {});
    expect(await api.isSupported()).toBe(true);
    stubWebGl2(false);
    expect(await api.isSupported()).toBe(false);
  });

  test('forced webgpu needs an adapter; forced webgl2 needs WebGL2', async () => {
    const { api, gpu } = await setup();
    stubWebGl2(true);
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => null } });
    await gpu.init({ wasm: EMPTY_WASM(), gpu: { backend: 'webgpu' } }).catch(() => undefined);
    expect(await api.isSupported()).toBe(false);
    await gpu.init({ gpu: { backend: 'webgl2' } });
    expect(await api.isSupported()).toBe(true);
  });

  test('never throws', async () => {
    const { api } = await setup();
    vi.spyOn(document, 'createElement').mockImplementation(() => {
      throw new Error('no canvas');
    });
    vi.stubGlobal('navigator', {
      gpu: {
        requestAdapter: async () => {
          throw new Error('boom');
        },
      },
    });
    expect(await api.isSupported()).toBe(false);
  });
});
