// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// The canvas package's `init({ gpu })` and `isSupported()` with stubs (WART-39). The glue file
// does not exist until the build runs, so it is replaced; `vi.resetModules()` gives every test
// fresh dedup state.
vi.mock('../wasm/canvas.js', () => ({
  default: async () => undefined,
  text_measure_invalidate: () => undefined,
  Handle: class {},
}));

const W040 = '[wasmchart W040] init({ gpu }) is ignored by @wasmchart/canvas';
// The smallest valid wasm module: magic + version.
const EMPTY_WASM = () => new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]).buffer;

let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.resetModules();
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  warnSpy.mockRestore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('init({ gpu }) in @wasmchart/canvas', () => {
  test('a gpu backend logs exactly one W040 warning', async () => {
    const { init } = await import('../src/index');
    await init({ wasm: EMPTY_WASM(), gpu: { backend: 'webgl2' } });
    expect(warnSpy.mock.calls).toEqual([[W040]]);
  });

  test('{} and { backend: "auto" } warn too, once per page', async () => {
    const { init } = await import('../src/index');
    await init({ wasm: EMPTY_WASM(), gpu: {} });
    await init({ gpu: { backend: 'auto' } });
    await init({ gpu: { backend: 'webgpu' } });
    expect(warnSpy.mock.calls).toEqual([[W040]]);
  });

  test('without gpu there is no warning', async () => {
    const { init } = await import('../src/index');
    await init({ wasm: EMPTY_WASM() });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('warnings: false silences it, and a later init prints it', async () => {
    const { init } = await import('../src/index');
    await init({ wasm: EMPTY_WASM(), warnings: false, gpu: {} });
    expect(warnSpy).not.toHaveBeenCalled();
    await init({ warnings: true, gpu: {} });
    expect(warnSpy.mock.calls).toEqual([[W040]]);
  });

  test('omitting warnings leaves the last explicit value', async () => {
    const { init } = await import('../src/index');
    await init({ wasm: EMPTY_WASM(), warnings: false });
    await init({ gpu: {} });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('the warning is printed before the engine starts to load', async () => {
    const { init } = await import('../src/index');
    const fetchSpy = vi.fn(async () => {
      expect(warnSpy).toHaveBeenCalledTimes(1);
      return new Response(EMPTY_WASM(), { headers: { 'content-type': 'application/wasm' } });
    });
    vi.stubGlobal('fetch', fetchSpy);
    const p = init({ gpu: {} });
    expect(warnSpy.mock.calls).toEqual([[W040]]);
    await p;
    expect(fetchSpy).toHaveBeenCalled();
  });
});

describe('isSupported() in @wasmchart/canvas', () => {
  test('is true when a 2D context exists, false when it does not', async () => {
    const { isSupported } = await import('../src/index');
    const getContext = vi.fn(() => ({}));
    vi.spyOn(document, 'createElement').mockImplementation(() => ({ getContext }) as never);
    expect(await isSupported()).toBe(true);
    expect(getContext).toHaveBeenCalledWith('2d');
    getContext.mockReturnValue(null as never);
    expect(await isSupported()).toBe(false);
  });

  test('never throws', async () => {
    const { isSupported } = await import('../src/index');
    vi.spyOn(document, 'createElement').mockImplementation(() => {
      throw new Error('no canvas');
    });
    expect(await isSupported()).toBe(false);
  });

  test('is false without a document', async () => {
    const { isSupported } = await import('../src/index');
    vi.stubGlobal('document', undefined);
    expect(await isSupported()).toBe(false);
  });
});
