import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const distIndex = fileURLToPath(new URL('../dist/index.js', import.meta.url));

describe('@wasmchart/canvas exports the line chart', () => {
  it('exports `line` from the entry point', async () => {
    if (!existsSync(distIndex)) throw new Error('run pnpm build first');
    const { line } = await import(distIndex);
    expect(line.type).toBe('line');
    expect(line.a11yName).toBe('Line chart');
    expect(line.marker).toBe('wasmchart:chart:line');
  });
});
