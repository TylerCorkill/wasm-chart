import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { describe, expect, test, vi } from 'vitest';
import { findUsedCharts } from '../src/index';
import { root } from './helpers';

vi.setConfig({ testTimeout: 120_000 });

/** Bundles `contents` the way an app build would: esbuild with minification. */
async function bundle(contents: string): Promise<string> {
  const res = await build({
    stdin: { contents, resolveDir: root, loader: 'ts' },
    bundle: true,
    minify: true,
    format: 'esm',
    write: false,
    logLevel: 'silent',
  });
  return res.outputFiles[0]!.text;
}

describe('findUsedCharts', () => {
  test('returns the chart names of the markers, sorted and unique', () => {
    expect(findUsedCharts(['x"wasmchart:chart:line"', 'wasmchart:chart:histogram wasmchart:chart:line', 'nothing'])).toEqual([
      'histogram',
      'line',
    ]);
    expect(findUsedCharts([])).toEqual([]);
  });

  test('finds the marker in an esbuild --minify bundle of the real line chart module (X4)', async () => {
    const code = await bundle(`import { line } from './packages/api/src/charts/line'; (globalThis as any).chart = line;`);
    expect(code).toContain('wasmchart:chart:line');
    expect(findUsedCharts([code])).toEqual(['line']);
  });

  test('finds no marker for a chart that is imported but not used', async () => {
    const code = await bundle(
      `import { line } from './packages/api/src/charts/line';
       import { histogram } from './packages/api/src/charts/histogram';
       (globalThis as any).chart = line;`,
    );
    expect(findUsedCharts([code])).toEqual(['line']);
    const none = await bundle(`import { histogram } from './packages/api/src/charts/histogram'; export const unused = 1;`);
    expect(none).not.toContain('wasmchart:chart');
    expect(findUsedCharts([none])).toEqual([]);
  });

  test('finds both markers when both charts are used', async () => {
    const code = await bundle(
      `import { line } from './packages/api/src/charts/line';
       import { histogram } from './packages/api/src/charts/histogram';
       (globalThis as any).charts = [line, histogram];`,
    );
    expect(findUsedCharts([code])).toEqual(['histogram', 'line']);
  });

  test('finds the marker in a minified bundle of the built @wasmchart/canvas using only line', async () => {
    const dist = join(root, 'packages', 'canvas', 'dist', 'index.js');
    if (!existsSync(dist)) throw new Error('run pnpm build first');
    const code = await bundle(`import { line } from ${JSON.stringify(dist)}; (globalThis as any).chart = line;`);
    expect(findUsedCharts([code])).toEqual(['line']);
  });
});
