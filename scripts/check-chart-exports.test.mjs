import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { exportNames, sourceViolations } from './check-chart-exports.mjs';

let dir;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function sourceWith(text) {
  dir = mkdtempSync(join(tmpdir(), 'chart-exports-'));
  writeFileSync(join(dir, 'a.rs'), text);
  return dir;
}

describe('check-chart-exports source scan', () => {
  it('finds the whole word in code', () => {
    expect(sourceViolations(sourceWith('fn f(s: ChartSpec) {}\n'))).toHaveLength(1);
  });

  it('skips comment lines, ChartSpecError and longer names', () => {
    const src = ['// ChartSpec', '    /// ChartSpec', '//! ChartSpec', 'let e: ChartSpecError;', 'let x: MyChartSpec;'].join('\n');
    expect(sourceViolations(sourceWith(src))).toEqual([]);
  });

  it('fails closed on a missing directory', () => {
    expect(() => sourceViolations('/nonexistent-dir-for-check-chart-exports')).toThrow();
  });
});

describe('check-chart-exports wasm scan', () => {
  it('fails closed on a missing file', () => {
    expect(() => exportNames('/nonexistent-file.wasm')).toThrow('file not found');
  });

  it('lists the exports of a compiled module', () => {
    dir = mkdtempSync(join(tmpdir(), 'chart-exports-'));
    // (module (func (export "dummy_build")))
    const bytes = new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 7, 15, 1, 11, 100, 117, 109, 109, 121, 95, 98, 117,
      105, 108, 100, 0, 0, 10, 4, 1, 2, 0, 11,
    ]);
    const file = join(dir, 'm.wasm');
    writeFileSync(file, bytes);
    expect(exportNames(file)).toEqual(['dummy_build']);
  });
});
