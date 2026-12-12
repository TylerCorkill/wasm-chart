import { describe, expect, it } from 'vitest';
import { BINS, binCounts, lineGeometry, makeData } from '../src/kernels';

describe('TS kernels', () => {
  it('bins a known input (same input as the Rust test)', () => {
    const values = new Float64Array([0, 3, 13, 32, 63, 64, 20, NaN, Infinity, 7]);
    const expected = new Uint32Array(BINS);
    for (const i of [0, 2, 5, 10, 15, 25]) expected[i] = 1;
    expected[49] = 2; // 63 and 64 (= max, lands in the closed last bin)
    expect(Array.from(binCounts(values))).toEqual(Array.from(expected));
  });

  it('maps a zero range to the start of the output range', () => {
    expect(binCounts(new Float64Array([5, 5]))[0]).toBe(2);
    expect(Array.from(lineGeometry(new Float64Array([1, 1]), new Float64Array([2, 2])))).toEqual([0, 500, 0, 500]);
  });

  it('maps line extents to the pixel box', () => {
    const g = lineGeometry(new Float64Array([0, 5, 10]), new Float64Array([-1, 0, 1]));
    expect(Array.from(g)).toEqual([0, 500, 500, 250, 1000, 0]);
  });

  it('generates deterministic data', () => {
    const a = makeData(1000);
    const b = makeData(1000);
    expect(a.hist).toEqual(b.hist);
    expect(a.y).toEqual(b.y);
  });
});
