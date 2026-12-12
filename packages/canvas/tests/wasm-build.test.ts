import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const wasmFile = fileURLToPath(new URL('../dist/canvas.wasm', import.meta.url));
const glueFile = fileURLToPath(new URL('../wasm/canvas.js', import.meta.url));

describe('canvas.wasm build', () => {
  it('instantiates through the glue and exports version()', async () => {
    if (!existsSync(wasmFile) || !existsSync(glueFile)) throw new Error('run pnpm build first');
    const glue = await import(glueFile);
    glue.initSync({ module: readFileSync(wasmFile) });
    expect(glue.version()).toBe('0.0.0');
  });
});
