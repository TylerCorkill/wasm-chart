import { describe, expect, test } from 'vitest';
import type { ChartSpec } from '../src/generated/spec';
import { firstAffectedStage, mergeSpec } from '../src/spec-diff';

const spec = (s: object) => s as unknown as ChartSpec;

describe('mergeSpec', () => {
  test('plain objects merge key by key and the inputs are not changed', () => {
    const current = spec({ type: 'line', x: { field: 't', scale: 'time' }, title: 'a' });
    const merged = mergeSpec(current, { x: { scale: 'linear' }, y: { field: 'v' } });
    expect(merged).toEqual({ type: 'line', x: { field: 't', scale: 'linear' }, y: { field: 'v' }, title: 'a' });
    expect(current).toEqual({ type: 'line', x: { field: 't', scale: 'time' }, title: 'a' });
  });

  test('arrays replace the old value whole', () => {
    const merged = mergeSpec(spec({ type: 'histogram', bins: { thresholds: [1, 2, 3] } }), {
      bins: { thresholds: [5] },
    });
    expect((merged as unknown as { bins: unknown }).bins).toEqual({ thresholds: [5] });
    const series = mergeSpec(spec({ series: [{ id: 'a' }, { id: 'b' }] }), { series: [{ id: 'c' }] });
    expect((series as unknown as { series: unknown }).series).toEqual([{ id: 'c' }]);
  });

  test('typed arrays replace whole and are the same instance', () => {
    const thresholds = Float64Array.of(1, 2);
    const merged = mergeSpec(spec({ bins: { thresholds: Float64Array.of(9) } }), { bins: { thresholds } });
    expect((merged as unknown as { bins: { thresholds: unknown } }).bins.thresholds).toBe(thresholds);
  });

  test('anything under data is taken whole, never merged into', () => {
    const old = { t: Float64Array.of(1), y: Float64Array.of(2) };
    const next = { t: Float64Array.of(3) };
    const merged = mergeSpec(spec({ data: old }), { data: next }) as unknown as { data: unknown };
    expect(merged.data).toBe(next);
    const inSeries = mergeSpec(spec({ x: { field: 'a' } }), { series: [{ id: 'a', data: next }] }) as unknown as {
      series: { data: unknown }[];
    };
    expect(inSeries.series[0]!.data).toBe(next);
  });

  test('a key set to undefined is removed, also inside a nested object', () => {
    const merged = mergeSpec(spec({ type: 'line', curve: 'step', y: { scale: 'log', field: 'v' } }), {
      curve: undefined,
      y: { scale: undefined },
    });
    expect(merged).toEqual({ type: 'line', y: { field: 'v' } });
    expect('curve' in merged).toBe(false);
  });

  test('null is a plain value', () => {
    const merged = mergeSpec(spec({ type: 'line', title: 'a' }), { title: null });
    expect((merged as unknown as { title: unknown }).title).toBeNull();
  });

  test('an undefined key inside a new nested object is dropped', () => {
    const merged = mergeSpec(spec({ type: 'line' }), { y: { scale: undefined, label: 'ms' } });
    expect((merged as unknown as { y: unknown }).y).toEqual({ label: 'ms' });
  });
});

const D1 = { t: Float64Array.of(1, 2), ms: Float64Array.of(1, 2) };
const D2 = { t: Float64Array.of(1, 2), ms: Float64Array.of(3, 4) };
const line = (extra: object = {}) =>
  spec({
    type: 'line',
    x: { field: 't' },
    y: { field: 'ms' },
    series: [
      { id: 'a', data: D1 },
      { id: 'b', data: D2 },
    ],
    ...extra,
  });
const H = { values: Float64Array.of(1, 2) };
const hist = (extra: object = {}) => spec({ type: 'histogram', data: H, ...extra });

describe('firstAffectedStage: one test per table row', () => {
  const merge = (base: ChartSpec, partial: object) => mergeSpec(base, partial);

  test.each([
    ['series[i].data new object', () => merge(line(), { series: [{ id: 'a', data: { ...D1 } }, { id: 'b', data: D2 }] }), line(), 3],
    [
      'the data of an added series',
      () => merge(line(), { series: [{ id: 'a', data: D1 }, { id: 'b', data: D2 }, { id: 'c', data: { ...D1 } }] }),
      line(),
      3,
    ],
    ['top-level data new object', () => merge(hist(), { data: { values: Float64Array.of(1, 2) } }), hist(), 3],
    ['series ids', () => merge(line(), { series: [{ id: 'a', data: D1 }, { id: 'z', data: D2 }] }), line(), 4],
    ['series count', () => merge(line(), { series: [{ id: 'a', data: D1 }] }), line(), 4],
    ['series order', () => merge(line(), { series: [{ id: 'b', data: D2 }, { id: 'a', data: D1 }] }), line(), 4],
    ['x.field', () => merge(line(), { x: { field: 'u' } }), line(), 4],
    ['y.field', () => merge(line(), { y: { field: 'v' } }), line(), 4],
    ['bins (any sub-key)', () => merge(hist({ bins: { count: 5 } }), { bins: { count: 6 } }), hist({ bins: { count: 5 } }), 4],
    ['bins.thresholds', () => merge(hist({ bins: { thresholds: [1, 2] } }), { bins: { thresholds: [1, 3] } }), hist({ bins: { thresholds: [1, 2] } }), 4],
    ['y.normalize', () => merge(hist(), { y: { normalize: 'percent' } }), hist(), 4],
    ['x.scale', () => merge(line(), { x: { scale: 'time' } }), line(), 5],
    ['y.scale', () => merge(line(), { y: { scale: 'log' } }), line(), 5],
    ['x.utc', () => merge(line(), { x: { utc: true } }), line(), 5],
    ['y.zero', () => merge(line(), { y: { zero: true } }), line(), 5],
    ['title', () => merge(line(), { title: 'x' }), line(), 6],
    ['x.label', () => merge(line(), { x: { label: 'x' } }), line(), 6],
    ['y.label', () => merge(line(), { y: { label: 'y' } }), line(), 6],
    ['legend', () => merge(line(), { legend: false }), line(), 6],
    ['x.grid', () => merge(line(), { x: { grid: true } }), line(), 6],
    ['y.grid', () => merge(line(), { y: { grid: false } }), line(), 6],
    ['theme', () => merge(line(), { theme: 'dark' }), line(), 6],
    ['series[i].name', () => merge(line(), { series: [{ id: 'a', data: D1, name: 'A' }, { id: 'b', data: D2 }] }), line(), 6],
    ['curve', () => merge(line(), { curve: 'step' }), line(), 7],
    ['markers', () => merge(line(), { markers: true }), line(), 7],
    ['series[i].markers', () => merge(line(), { series: [{ id: 'a', data: D1, markers: true }, { id: 'b', data: D2 }] }), line(), 7],
    ['series[i].color', () => merge(line(), { series: [{ id: 'a', data: D1, color: '#ff0000' }, { id: 'b', data: D2 }] }), line(), 7],
    ['tooltip', () => merge(line(), { tooltip: false }), line(), 'none'],
    ['ariaLabel', () => merge(line(), { ariaLabel: 'a chart' }), line(), 'none'],
  ] as const)('%s', (_name, next, prev, expected) => {
    expect(firstAffectedStage(prev, next())).toBe(expected);
  });

  test('a none row never masks a real stage', () => {
    expect(firstAffectedStage(line(), merge(line(), { title: 'x', tooltip: false }))).toBe(6);
  });

  test('the minimum over the changed keys', () => {
    expect(firstAffectedStage(line(), merge(line(), { curve: 'step', y: { scale: 'log' }, title: 'x' }))).toBe(5);
  });

  test('a structurally equal spec is none', () => {
    expect(firstAffectedStage(line(), mergeSpec(line(), {}))).toBe('none');
    expect(firstAffectedStage(line({ curve: 'step' }), line({ curve: 'step' }))).toBe('none');
  });

  test('the same data instance is not stage 3', () => {
    const prev = line();
    const next = merge(prev, { title: 'x' });
    expect(firstAffectedStage(prev, next)).toBe(6);
  });

  test('a new data instance with equal contents is stage 3', () => {
    const next = merge(line(), { series: [{ id: 'a', data: { t: Float64Array.of(1, 2), ms: Float64Array.of(1, 2) } }, { id: 'b', data: D2 }] });
    expect(firstAffectedStage(line(), next)).toBe(3);
  });

  test('plain arrays and Date arrays under data compare by identity', () => {
    const a = spec({ type: 'line', series: [{ id: 'a', data: { t: [new Date(0)], y: [1] } }] });
    const b = spec({ type: 'line', series: [{ id: 'a', data: { t: [new Date(0)], y: [1] } }] });
    expect(firstAffectedStage(a, b)).toBe(3);
  });

  test('a type change is a rebuild', () => {
    expect(firstAffectedStage(line(), hist())).toBe('rebuild');
  });

  test('a key the table does not know is stage 2', () => {
    expect(firstAffectedStage(line(), merge(line(), { somethingNew: 1 }))).toBe(2);
    expect(firstAffectedStage(line(), merge(line(), { x: { unknownAxisKey: 1 } }))).toBe(2);
  });

  test('a removed key is a change', () => {
    expect(firstAffectedStage(line({ curve: 'step' }), merge(line({ curve: 'step' }), { curve: undefined }))).toBe(7);
  });
});
