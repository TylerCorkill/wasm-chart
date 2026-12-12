import { describe, expect, it } from 'vitest';
import { extractData, toColumns } from '../../src/data/columns';
import { ChartSpecError } from '../../src/errors';

function thrown(fn: () => unknown): ChartSpecError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ChartSpecError);
    return err as ChartSpecError;
  }
  throw new Error('expected a ChartSpecError');
}

describe('toColumns: column objects', () => {
  it('returns a Float64Array as the same instance', () => {
    const t = new Float64Array([1, 2, 3]);
    const [col] = toColumns({ t }, 'data');
    expect(col).toEqual({ name: 't', kind: 'f64', values: t });
    expect(col.values).toBe(t);
  });

  it('passes a subview through as the same instance', () => {
    const view = new Float64Array([1, 2, 3, 4]).subarray(1, 3);
    expect(toColumns({ t: view }, 'data')[0].values).toBe(view);
  });

  it('converts number[] with null and undefined to NaN', () => {
    const [col] = toColumns({ y: [1, null, undefined, 4] }, 'data');
    expect(col.kind).toBe('f64');
    expect(Array.from(col.values as Float64Array)).toEqual([1, NaN, NaN, 4]);
  });

  it('treats array holes as missing', () => {
    // eslint-disable-next-line no-sparse-arrays
    const [col] = toColumns({ y: [1, , 3] as number[] }, 'data');
    expect(Array.from(col.values as Float64Array)).toEqual([1, NaN, 3]);
  });

  it('converts a Float32Array to a Float64Array', () => {
    const src = new Float32Array([0.5, 1.5]);
    const [col] = toColumns({ y: src }, 'data');
    expect(col.kind).toBe('f64');
    expect(col.values).toBeInstanceOf(Float64Array);
    expect(col.values).not.toBe(src);
    expect(Array.from(col.values as Float64Array)).toEqual([0.5, 1.5]);
  });

  it('converts Date[] to time milliseconds, invalid Date to NaN', () => {
    const [col] = toColumns({ t: [new Date(1000), null, new Date('nope')] }, 'data');
    expect(col.kind).toBe('time');
    expect(Array.from(col.values as Float64Array)).toEqual([1000, NaN, NaN]);
  });

  it('keeps a string column with nulls', () => {
    const [col] = toColumns({ c: ['a', null, undefined, 'b'] }, 'data');
    expect(col).toEqual({ name: 'c', kind: 'str', values: ['a', null, null, 'b'] });
  });

  it('makes an all-null or empty column an f64 column of NaN', () => {
    const cols = toColumns({ a: [null, undefined], b: [] }, 'data');
    expect(cols.map((c) => c.kind)).toEqual(['f64', 'f64']);
    expect(Array.from(cols[0].values as Float64Array)).toEqual([NaN, NaN]);
    expect(cols[1].values).toHaveLength(0);
  });

  it('keeps the key order of the input and does not check lengths', () => {
    const cols = toColumns({ b: [1], a: [1, 2, 3] }, 'data');
    expect(cols.map((c) => c.name)).toEqual(['b', 'a']);
  });

  it('rejects a mixed column with the index in the path', () => {
    const err = thrown(() => toColumns({ t: [1, 2, 3, 4, 5, 'x'] }, 'data'));
    expect(err.path).toBe('data.t[5]');
    expect(err.detail).toBe('expected number, got string');
    expect(err.message).toBe('data.t[5]: expected number, got string');
    expect(err.name).toBe('ChartSpecError');
  });

  it('names Date and string expectations', () => {
    expect(thrown(() => toColumns({ t: [new Date(0), 1] }, 'd')).detail).toBe('expected Date, got number');
    expect(thrown(() => toColumns({ c: ['a', new Date(0)] }, 'd')).detail).toBe('expected string, got Date');
  });

  it('rejects a boolean, in the first or a later position', () => {
    expect(thrown(() => toColumns({ y: [1, true] }, 'data')).path).toBe('data.y[1]');
    const err = thrown(() => toColumns({ y: [null, false] }, 'data'));
    expect(err.path).toBe('data.y[1]');
    expect(err.detail).toBe('expected number, Date or string, got boolean');
  });

  it('rejects objects and bigint values', () => {
    expect(thrown(() => toColumns({ y: [1, {}] }, 'data')).detail).toBe('expected number, got object');
    expect(thrown(() => toColumns({ y: [1, 2n] }, 'data')).detail).toBe('expected number, got bigint');
  });

  it('rejects columns that are not arrays', () => {
    for (const bad of [{}, 'abc', 5, null, new DataView(new ArrayBuffer(8)), new BigInt64Array(2)]) {
      const err = thrown(() => toColumns({ y: bad } as never, 'data'));
      expect(err.path).toBe('data.y');
      expect(err.detail).toBe('expected an array or typed array');
    }
  });

  it('rejects data that is not an object or array', () => {
    for (const bad of [null, undefined, 'x', 5, () => 1, new Float64Array(2)]) {
      const err = thrown(() => toColumns(bad as never, 'series[0].data'));
      expect(err.path).toBe('series[0].data');
      expect(err.detail).toBe('expected an object or an array of objects');
    }
  });

  it('gives an empty result for {} and []', () => {
    expect(toColumns({}, 'data')).toEqual([]);
    expect(toColumns([], 'data')).toEqual([]);
  });
});

describe('toColumns: rows', () => {
  it('turns rows into columns, with a missing key as a missing value', () => {
    const cols = toColumns([{ t: 1, y: 10 }, { t: 2 }, { y: 30, t: 3 }], 'data');
    expect(cols.map((c) => c.name)).toEqual(['t', 'y']);
    expect(Array.from(cols[0].values as Float64Array)).toEqual([1, 2, 3]);
    expect(Array.from(cols[1].values as Float64Array)).toEqual([10, NaN, 30]);
  });

  it('takes column names from the union of keys in first-seen order', () => {
    const cols = toColumns([{ a: 1 }, { b: 'x', a: 2 }], 'data');
    expect(cols.map((c) => [c.name, c.kind])).toEqual([
      ['a', 'f64'],
      ['b', 'str'],
    ]);
    expect(cols[1].values).toEqual([null, 'x']);
  });

  it('accepts Object.create(null) rows', () => {
    const row = Object.assign(Object.create(null) as object, { a: 1 });
    expect(toColumns([row as Record<string, unknown>], 'data')).toHaveLength(1);
  });

  it('rejects a row that is not an object', () => {
    for (const bad of [null, 5, 'x', [1], new Date(0), undefined]) {
      const err = thrown(() => toColumns([{ a: 1 }, bad as never], 'data'));
      expect(err.path).toBe('data[1]');
      expect(err.detail).toBe('expected an object');
    }
  });

  it('reports a type error as <path>.<name>[<row>]', () => {
    const err = thrown(() => toColumns([{ a: 1 }, { a: 2 }, { a: 'x' }], 'series[0].data'));
    expect(err.path).toBe('series[0].data.a[2]');
  });

  it('rejects nested objects and arrays as values', () => {
    expect(thrown(() => toColumns([{ a: { b: 1 } }], 'data')).path).toBe('data.a[0]');
    expect(thrown(() => toColumns([{ a: [1] }], 'data')).detail).toBe('expected number, Date or string, got object');
  });
});

describe('extractData', () => {
  it('replaces each data property and collects columns and paths', () => {
    const t = new Float64Array([1, 2]);
    const spec = {
      type: 'line',
      series: [
        { data: { t, y: [1, 2] }, name: 'a' },
        { data: [{ t: 1, y: 2 }], name: 'b' },
      ],
    };
    const before = structuredClone(spec);
    const out = extractData(spec);
    expect(out.paths).toEqual(['series[0].data', 'series[1].data']);
    expect(out.spec).toEqual({
      type: 'line',
      series: [
        { data: { $data: 0 }, name: 'a' },
        { data: { $data: 1 }, name: 'b' },
      ],
    });
    expect(out.data).toHaveLength(2);
    expect(out.data[0][0].values).toBe(t);
    expect(spec).toEqual(before);
    expect(spec.series[0].data.t).toBe(t);
  });

  it('handles data at the root and any depth, without recursing into the replaced value', () => {
    const out = extractData({ data: { data: [1] }, meta: { data: { x: [1] } }, keep: [1, { a: 2 }] });
    expect(out.paths).toEqual(['data', 'meta.data']);
    expect(out.spec).toEqual({ data: { $data: 0 }, meta: { data: { $data: 1 } }, keep: [1, { a: 2 }] });
    expect(out.data[0].map((c) => c.name)).toEqual(['data']);
  });

  it('shares non-plain values by reference and keeps undefined', () => {
    const d = new Date(0);
    const f = () => 1;
    const out = extractData({ d, f, u: undefined }) as { spec: Record<string, unknown> };
    expect(out.spec.d).toBe(d);
    expect(out.spec.f).toBe(f);
    expect('u' in out.spec).toBe(true);
  });

  it('copies plain objects and arrays', () => {
    const inner = { a: [1] };
    const out = extractData({ inner }).spec as { inner: typeof inner };
    expect(out.inner).not.toBe(inner);
    expect(out.inner.a).not.toBe(inner.a);
  });

  it('throws ChartSpecError with the path of bad data', () => {
    const err = thrown(() => extractData({ series: [{ data: 5 }] }));
    expect(err.path).toBe('series[0].data');
  });
});
