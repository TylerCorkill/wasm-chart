import { afterEach, describe, expect, it, vi } from 'vitest';

// The smallest valid wasm module: magic number + version 1.
const EMPTY_WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]).buffer;

afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
});

describe('init() and font registration', () => {
  it('registers the instance text_measure_invalidate exactly once across two init() calls', async () => {
    vi.resetModules();
    const fonts = new EventTarget() as EventTarget & { ready: Promise<unknown> };
    fonts.ready = Promise.resolve();
    (globalThis as { document?: unknown }).document = { fonts };

    const { createLoader } = await import('../src/loader');
    const glue = { default: vi.fn(async () => undefined), text_measure_invalidate: vi.fn() };
    const loader = createLoader({ defaultWasmUrl: () => new URL('https://example.test/x.wasm'), glue });

    await loader.init({ wasm: EMPTY_WASM.slice(0) });
    await loader.init();
    await loader.load();
    expect(glue.default).toHaveBeenCalledTimes(1);

    fonts.dispatchEvent(new Event('loadingdone'));
    expect(glue.text_measure_invalidate).toHaveBeenCalledTimes(1);
  });
});
