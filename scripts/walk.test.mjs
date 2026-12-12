import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Gen, walk } from '../tests/fixtures/gen.ts';

const golden = JSON.parse(readFileSync(new URL('../tests/fixtures/walk-golden.json', import.meta.url), 'utf8'));

describe('walk (X11, WART-30)', () => {
  it('reproduces walk-golden.json within 1e-10', () => {
    const g = new Gen(golden.seed);
    expect(golden.walks).toHaveLength(3);
    for (const want of golden.walks) {
      const got = walk(g, golden.n);
      expect(got).toBeInstanceOf(Float64Array);
      expect(got).toHaveLength(20);
      got.forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThanOrEqual(1e-10));
    }
  });

  it('starts with the first normal', () => {
    expect(walk(new Gen(42), 1)[0]).toBe(new Gen(42).normal());
  });
});
