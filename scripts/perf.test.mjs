// The pure parts of scripts/perf.mjs. No timing is asserted here (X5).
import { describe, expect, it } from 'vitest';
import { BIN_ROWS, LINE_ROWS as ROWS, mergeMeasurements, renderBinTable, renderTable, replaceTable, ROWS as ALL_ROWS, rowKey } from './perf.mjs';

describe('perf rows and keys', () => {
  it('has the 10 line rows with X5 keys', () => {
    const keys = ROWS.map(rowKey);
    expect(keys).toHaveLength(10);
    expect(new Set(keys).size).toBe(10);
    expect(keys).toContain('line-first-draw-10k:canvas:dpr1');
    expect(keys).toContain('line-first-draw-10k:gpu-webgpu:dpr2');
    expect(keys).toContain('line-first-draw-10k:gpu-webgl2:dpr1');
    expect(keys).toContain('line-redraw-1m:gpu-webgpu:dpr1');
    expect(keys).toContain('line-redraw-1m:gpu-webgl2:dpr2');
  });

  it('has the 6 bin-1m rows with X5 keys', () => {
    expect(BIN_ROWS.map(rowKey)).toEqual(['default', 'count-30', 'sturges', 'scott', 'thresholds', 'width'].map((m) => `bin-1m:${m}`));
    expect(new Set(ALL_ROWS.map(rowKey)).size).toBe(16);
  });

  it('merges measurements, keeping keys other tickets wrote', () => {
    expect(mergeMeasurements({ 'bin-1m:default': 3, b: 1 }, { a: 2, b: 5 })).toEqual({ a: 2, b: 5, 'bin-1m:default': 3 });
  });
});

describe('perf table', () => {
  const machine = { model: 'Mac1,1', chip: 'Apple M1', memoryGb: 16, macos: '15.0', date: '2026-01-01' };
  const results = (median) => ({ median, p90: median + 1, min: median - 1, max: median + 2, runs: [median] });
  const browsers = [
    { id: 'chrome', version: '150.0', cells: ROWS.map((row) => ({ row, status: 'ok', results: results(row.package === 'canvas' ? 20 : 4) })) },
    { id: 'safari', version: null, cells: ROWS.map((row) => ({ row, status: 'not run' })) },
  ];

  it('renders one line per cell with the verdict only for Chrome', () => {
    const table = renderTable(machine, browsers);
    expect(table).toContain('Mac1,1 (Apple M1, 16 GB), macOS 15.0');
    expect(table).toContain('Chrome 150.0');
    expect(table).toContain('| Chrome | first draw, 10k points | canvas2d | 1 | 20.00 | 21.00 | 19.00 | 22.00 | MISSED |');
    expect(table).toContain('| Chrome | redraw, 1M points | gpu webgl2 | 2 | 4.00 | 5.00 | 3.00 | 6.00 | met |');
    expect(table).toContain('| Safari | redraw, 1M points | gpu webgpu | 1 | not run | | | | |');
  });

  it('replaces only what is between the markers', () => {
    const doc = 'intro\n<!-- perf:table:start -->\nold\n<!-- perf:table:end -->\nnotes\n';
    const out = replaceTable(doc, 'NEW');
    expect(out).toBe('intro\n<!-- perf:table:start -->\n\nNEW\n\n<!-- perf:table:end -->\nnotes\n');
    expect(replaceTable(out, 'NEW')).toBe(out);
    expect(() => replaceTable('no markers', 'x')).toThrow();
  });
});

describe('binning table', () => {
  const machine = { model: 'Mac1,1', chip: 'Apple M1', memoryGb: 16, macos: '15.0', date: '2026-01-01' };
  const results = (median) => ({ median, p90: median + 1, min: median - 1, max: median + 2, runs: [median] });
  const browsers = [
    { id: 'chrome', version: '150.0', cells: BIN_ROWS.map((row, i) => ({ row, status: 'ok', results: results(i === 0 ? 60 : 10) })) },
    { id: 'safari', version: null, cells: BIN_ROWS.map((row) => ({ row, status: 'not run' })) },
  ];

  it('renders one row per method and browser, judging only Chrome', () => {
    const table = renderBinTable(machine, browsers);
    expect(table).toContain('Mac1,1 (Apple M1, 16 GB), macOS 15.0');
    expect(table).toContain('| Chrome 150.0 | default | 60.00 | 61.00 | 59.00 | 62.00 | MISSED |');
    expect(table).toContain('| Chrome 150.0 | width | 10.00 | 11.00 | 9.00 | 12.00 | met |');
    expect(table).toContain('| Safari | scott | not run | | | | |');
  });
});
