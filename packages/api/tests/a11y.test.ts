import { describe, expect, test, vi } from 'vitest';
import { computeA11yLabel } from '../src/a11y';
import { defineChart } from '../src/define-chart';
import { register } from '../src/registry';

const spec = (extra: object) => ({ type: 'dummy', ...extra }) as never;

describe('computeA11yLabel', () => {
  register(defineChart('dummy', vi.fn(), { a11yName: 'Dummy chart' }));

  test('registry name, then title, then ariaLabel', () => {
    expect(computeA11yLabel(spec({}))).toBe('Dummy chart');
    expect(computeA11yLabel(spec({ title: ' T ' }))).toBe('T');
    expect(computeA11yLabel(spec({ title: 'T', ariaLabel: ' A ' }))).toBe('A');
    expect(computeA11yLabel(spec({ title: 'T', ariaLabel: '  ' }))).toBe('T');
  });

  test('non-string title or ariaLabel falls through', () => {
    expect(computeA11yLabel(spec({ title: null }))).toBe('Dummy chart');
    expect(computeA11yLabel(spec({ title: 42, ariaLabel: {} }))).toBe('Dummy chart');
  });

  test('an unregistered type returns previous', () => {
    expect(computeA11yLabel({ type: 'nope', title: 'x' } as never, 'before')).toBe('before');
  });
});
