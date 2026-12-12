import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLoader, type Glue } from '../src/loader';

// The smallest valid wasm module: magic number + version 1.
const WASM_BYTES = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
const DEFAULT_URL = 'https://example.test/canvas.wasm';

function wasmBuffer(): ArrayBuffer {
  return WASM_BYTES.slice().buffer;
}

function wasmResponse(contentType = 'application/wasm', init: ResponseInit = {}): Response {
  return new Response(wasmBuffer(), { status: 200, headers: { 'content-type': contentType }, ...init });
}

function fakeGlue() {
  const received: unknown[] = [];
  const glue = {
    default: vi.fn(async (o: { module_or_path: WebAssembly.Module }) => {
      received.push(o.module_or_path);
      return {};
    }),
    version: () => '0.0.0',
    text_measure_invalidate: vi.fn(),
  } satisfies Glue & { version(): string };
  return { glue, received };
}

function setup() {
  const { glue, received } = fakeGlue();
  const defaultWasmUrl = vi.fn(() => new URL(DEFAULT_URL));
  const loader = createLoader({ defaultWasmUrl, glue });
  return { loader, glue, received, defaultWasmUrl };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('createLoader', () => {
  it('(a) URL input fetches once and resolves with a Module', async () => {
    const fetchMock = vi.fn(async () => wasmResponse());
    vi.stubGlobal('fetch', fetchMock);
    const { loader, received } = setup();
    await loader.init({ wasm: new URL('https://example.test/custom.wasm') });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(received[0]).toBeInstanceOf(WebAssembly.Module);
  });

  it('(b) Response with application/wasm uses compileStreaming', async () => {
    const streaming = vi.spyOn(WebAssembly, 'compileStreaming');
    const compile = vi.spyOn(WebAssembly, 'compile');
    const { loader, received } = setup();
    await loader.init({ wasm: wasmResponse('application/wasm') });
    expect(streaming).toHaveBeenCalledTimes(1);
    expect(compile).not.toHaveBeenCalled();
    expect(received[0]).toBeInstanceOf(WebAssembly.Module);
  });

  it('(c) Response with application/octet-stream uses compile(arrayBuffer)', async () => {
    const streaming = vi.spyOn(WebAssembly, 'compileStreaming');
    const compile = vi.spyOn(WebAssembly, 'compile');
    const { loader } = setup();
    await loader.init({ wasm: wasmResponse('application/octet-stream') });
    expect(streaming).not.toHaveBeenCalled();
    expect(compile).toHaveBeenCalledTimes(1);
    expect(compile.mock.calls[0]![0]).toBeInstanceOf(ArrayBuffer);
  });

  it('(d) compileStreaming throwing TypeError falls back to compile', async () => {
    vi.spyOn(WebAssembly, 'compileStreaming').mockRejectedValue(new TypeError('unsupported'));
    const compile = vi.spyOn(WebAssembly, 'compile');
    const { loader, received } = setup();
    await loader.init({ wasm: wasmResponse('application/wasm') });
    expect(compile).toHaveBeenCalledTimes(1);
    expect(received[0]).toBeInstanceOf(WebAssembly.Module);
  });

  it('(e) ArrayBuffer input compiles directly', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { loader, received } = setup();
    await loader.init({ wasm: wasmBuffer() });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(received[0]).toBeInstanceOf(WebAssembly.Module);
  });

  it('(e2) string input is passed to fetch unchanged', async () => {
    const fetchMock = vi.fn(async () => wasmResponse());
    vi.stubGlobal('fetch', fetchMock);
    const { loader } = setup();
    await loader.init({ wasm: './assets/canvas.wasm' });
    expect(fetchMock).toHaveBeenCalledWith('./assets/canvas.wasm');
  });

  it('(e3) an unsupported value rejects with a TypeError', async () => {
    const { loader, glue } = setup();
    const bad = Promise.resolve(wasmResponse()) as unknown as Response;
    await expect(loader.init({ wasm: bad })).rejects.toThrow(
      new TypeError('wasmchart: init({ wasm }) expects a string, URL, Response or ArrayBuffer'),
    );
    await expect(loader.init({ wasm: null as unknown as string })).rejects.toBeInstanceOf(TypeError);
    expect(glue.default).not.toHaveBeenCalled();
  });

  it('(f) a 404 Response rejects with the HTTP message and the Response as cause', async () => {
    const res = new Response('nope', { status: 404, statusText: 'Not Found' });
    vi.stubGlobal('fetch', vi.fn(async () => res));
    const { loader } = setup();
    const err = await loader.load().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe(`wasmchart: failed to load wasm: HTTP 404 Not Found (${DEFAULT_URL})`);
    expect((err as Error).cause).toBe(res);
  });

  it('(g) two load() calls and one init() load once', async () => {
    const fetchMock = vi.fn(async () => wasmResponse());
    vi.stubGlobal('fetch', fetchMock);
    const { loader, glue } = setup();
    const results = await Promise.all([loader.load(), loader.load(), loader.init()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(glue.default).toHaveBeenCalledTimes(1);
    expect(results[0]).toBe(glue);
    expect(results[1]).toBe(glue);
  });

  it('(h) init({ wasm }) after loading started rejects and leaves the load running', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => wasmResponse()));
    const { loader, glue } = setup();
    const first = loader.load();
    await expect(loader.init({ wasm: wasmBuffer() })).rejects.toThrow(
      'wasmchart: init({ wasm }) must be called before the first chart or init() call',
    );
    await expect(first).resolves.toBe(glue);
    // init(), init({}) and init({ wasm: undefined }) never hit the "too late" error.
    await expect(loader.init()).resolves.toBeUndefined();
    await expect(loader.init({})).resolves.toBeUndefined();
    await expect(loader.init({ wasm: undefined })).resolves.toBeUndefined();
  });

  it('(i) after a failed load the next call retries and can succeed', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('x', { status: 500, statusText: 'Server Error' }))
      .mockResolvedValueOnce(wasmResponse());
    vi.stubGlobal('fetch', fetchMock);
    const { loader, glue } = setup();
    await expect(loader.load()).rejects.toThrow('wasmchart: failed to load wasm: HTTP 500 Server Error');
    await expect(loader.load()).resolves.toBe(glue);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('(i2) compile errors are wrapped with the cause', async () => {
    const { loader } = setup();
    const err = (await loader.init({ wasm: new ArrayBuffer(4) }).catch((e: unknown) => e)) as Error;
    expect(err.message).toMatch(/^wasmchart: failed to load wasm: /);
    expect(err.cause).toBeInstanceOf(WebAssembly.CompileError);
  });

  it('(j) createLoader performs no fetch and does not call defaultWasmUrl', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { defaultWasmUrl } = setup();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(defaultWasmUrl).not.toHaveBeenCalled();
  });
});
