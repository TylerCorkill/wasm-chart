import { describe, expect, test, vi } from 'vitest';
import { defineChart } from '../src/define-chart';
import { getChart, register } from '../src/registry';

describe('defineChart', () => {
  test('returns a frozen object with the marker and the accessible name', () => {
    const getBuild = vi.fn();
    const def = defineChart('dummy', getBuild, { a11yName: 'Dummy chart' });
    expect(Object.isFrozen(def)).toBe(true);
    expect(def.type).toBe('dummy');
    expect(def.getBuild).toBe(getBuild);
    expect(def.a11yName).toBe('Dummy chart');
    expect(def.marker).toBe('wasmchart:chart:dummy');
  });

  test('accepts a marker that equals wasmchart:chart:<type> and rejects any other (X4)', () => {
    const def = defineChart('dummy', vi.fn(), { a11yName: 'Dummy chart', marker: 'wasmchart:chart:dummy' });
    expect(def.marker).toBe('wasmchart:chart:dummy');
    const bad = () =>
      defineChart('dummy', vi.fn(), { a11yName: 'Dummy chart', marker: 'wasmchart:chart:other' as 'wasmchart:chart:dummy' });
    expect(bad).toThrow(TypeError);
    expect(bad).toThrow("marker must be 'wasmchart:chart:dummy'");
  });

  test('a missing, empty or blank a11yName throws', () => {
    const message = 'wasmchart: defineChart requires a11yName';
    for (const options of [undefined, {}, { a11yName: '' }, { a11yName: '  ' }, { a11yName: 3 }]) {
      const call = () => defineChart('dummy', vi.fn(), options as unknown as { a11yName: string });
      expect(call).toThrow(TypeError);
      expect(call).toThrow(message);
    }
  });

  test('getChart returns the def after register, undefined before', () => {
    expect(getChart('registered-later')).toBeUndefined();
    const def = defineChart('registered-later', vi.fn(), { a11yName: 'Later' });
    register(def);
    expect(getChart('registered-later')).toBe(def);
  });
});
