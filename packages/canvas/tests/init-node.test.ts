import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const distIndex = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const distWasm = fileURLToPath(new URL('../dist/canvas.wasm', import.meta.url));

describe('@wasmchart/canvas init in Node', () => {
  it('loads dist/canvas.wasm from an ArrayBuffer', async () => {
    if (!existsSync(distIndex) || !existsSync(distWasm)) throw new Error('run pnpm build first');
    const instantiate = vi.spyOn(WebAssembly, 'instantiate');
    const { init } = await import(distIndex);
    // Node may back the Buffer with a larger ArrayBuffer, so pass an exact copy of the file.
    const bytes = readFileSync(distWasm);
    const wasm = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    await expect(init({ wasm })).resolves.toBeUndefined();
    expect(instantiate.mock.calls[0]![0]).toBeInstanceOf(WebAssembly.Module);
  });
});
