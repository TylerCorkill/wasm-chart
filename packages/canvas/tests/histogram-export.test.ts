import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const distIndex = fileURLToPath(new URL('../dist/index.js', import.meta.url));

describe('@wasmchart/canvas exports the histogram chart', () => {
  it('exports `histogram` from the entry point', async () => {
    if (!existsSync(distIndex)) throw new Error('run pnpm build first');
    const { histogram } = await import(distIndex);
    expect(histogram.type).toBe('histogram');
    expect(histogram.a11yName).toBe('Histogram');
    expect(histogram.marker).toBe('wasmchart:chart:histogram');
  });
});
