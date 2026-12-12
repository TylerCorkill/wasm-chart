import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Gen } from '../tests/fixtures/gen.ts';

const golden = JSON.parse(readFileSync(new URL('../tests/fixtures/gen-golden.json', import.meta.url), 'utf8'));

describe('shared generator (X11)', () => {
  it('reproduces the golden uniforms exactly and normals within 1e-12', () => {
    const g = new Gen(42);
    const uniforms = Array.from({ length: 1000 }, () => g.uniform());
    const normals = Array.from({ length: 1000 }, () => g.normal());
    expect(golden.uniforms).toHaveLength(1000);
    expect(golden.normals).toHaveLength(1000);
    expect(uniforms).toEqual(golden.uniforms);
    normals.forEach((v, i) => expect(Math.abs(v - golden.normals[i])).toBeLessThanOrEqual(1e-12));
  });
});
