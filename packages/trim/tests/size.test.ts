import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { describe, expect, test, vi } from 'vitest';
import { readRelease } from './helpers';
// @ts-expect-error plain .mjs script, no types
import { buildUnstripped } from '../scripts/build-unstripped.mjs';
// @ts-expect-error plain .mjs script, no types
import { measureTrimmedLine, measurementKeys, mergeMeasurements } from '../scripts/measure-trim.mjs';

vi.setConfig({ testTimeout: 120_000 });

const hasTwiggy = spawnSync('twiggy', ['--version']).status === 0;

describe('size of the canvas wasm without the histogram', () => {
  test('trimmedLine <= fullRaw - 0.9 * histogramRetained, on the unstripped build', async (ctx) => {
    if (!hasTwiggy) {
      if (process.env.CI) throw new Error('twiggy is not installed: cargo install twiggy --version 0.8.0 --locked');
      console.warn('skipping the size test: twiggy is not installed (cargo install twiggy --version 0.8.0 --locked)');
      ctx.skip();
    }
    const m = (await measureTrimmedLine(buildUnstripped())) as { fullRaw: number; trimmedLine: number; histogramRetained: number };
    const { fullRaw, trimmedLine, histogramRetained } = m;
    const release = readRelease('canvas');
    console.log(
      `canvas.wasm release: ${release.length} B raw, ${gzipSync(release).length} B gzip. Unstripped: full ${fullRaw} B, ` +
        `line only ${trimmedLine} B, histogram retained ${histogramRetained} B`,
    );
    expect(histogramRetained).toBeGreaterThan(0);
    expect(trimmedLine).toBeLessThanOrEqual(fullRaw - 0.9 * histogramRetained);
    mergeMeasurements(measurementKeys(m));
  });
});
