import { ChartSpecError } from '../errors';

/**
 * One column of chart data. A `Float64Array` is used as is (never copied in JS); other numeric
 * arrays are converted. `null` and `undefined` mean a missing value. The column's type is the
 * type of its first non-missing value: number, `Date` (a time) or string.
 */
export type ColumnInput =
  | Float64Array
  | ArrayLike<number | null | undefined>
  | ArrayLike<Date | null | undefined>
  | ArrayLike<string | null | undefined>;

/**
 * Chart data: either columns by name (`{ t: Float64Array, y: [1, 2] }`) or an array of row
 * objects (`[{ t: 1, y: 2 }]`). Rows are converted to columns; a key missing from a row is a missing value.
 */
export type DataInput = Record<string, ColumnInput> | Record<string, unknown>[];

export type NormalizedColumn =
  | { name: string; kind: 'f64' | 'time'; values: Float64Array }
  | { name: string; kind: 'str'; values: (string | null)[] };

/** Columns in the key order of the input. */
export type NormalizedColumns = NormalizedColumn[];

/** `<path>.<name>`, or just `<name>` when `path` is empty (same rule as the Rust builder). */
function at(path: string, name: string): string {
  return path === '' ? name : `${path}.${name}`;
}

function typeLabel(v: unknown): string {
  return v instanceof Date ? 'Date' : v === null ? 'null' : typeof v;
}

function isTypedColumn(v: unknown): v is ArrayLike<number> {
  return (
    ArrayBuffer.isView(v) && !(v instanceof DataView) && !(v instanceof BigInt64Array) && !(v instanceof BigUint64Array)
  );
}

function isArrayLikeColumn(v: unknown): v is ArrayLike<unknown> {
  return Array.isArray(v) || isTypedColumn(v);
}

/** Converts one column; `path` is the column's own path (`<data>.<name>`). */
function convertColumn(name: string, values: ArrayLike<unknown>, path: string): NormalizedColumn {
  if (values instanceof Float64Array) return { name, kind: 'f64', values };
  if (isTypedColumn(values)) return { name, kind: 'f64', values: Float64Array.from(values) };

  const n = values.length;
  let first: unknown;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v !== null && v !== undefined) {
      first = v;
      break;
    }
  }
  const expected = first === undefined ? undefined : first instanceof Date ? 'Date' : typeof first;
  if (expected !== undefined && expected !== 'number' && expected !== 'Date' && expected !== 'string') {
    const i = indexOfFirstPresent(values);
    throw new ChartSpecError(`${path}[${i}]`, `expected number, Date or string, got ${typeLabel(first)}`);
  }

  if (expected === 'string') {
    const out: (string | null)[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) out[i] = null;
      else if (typeof v === 'string') out[i] = v;
      else throw new ChartSpecError(`${path}[${i}]`, `expected string, got ${typeLabel(v)}`);
    }
    return { name, kind: 'str', values: out };
  }

  // number, Date, or nothing at all (all-null or empty: numbers filled with NaN)
  const isTime = expected === 'Date';
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v === null || v === undefined) out[i] = NaN;
    else if (isTime && v instanceof Date) out[i] = v.getTime();
    else if (!isTime && typeof v === 'number') out[i] = v;
    else throw new ChartSpecError(`${path}[${i}]`, `expected ${isTime ? 'Date' : 'number'}, got ${typeLabel(v)}`);
  }
  return { name, kind: isTime ? 'time' : 'f64', values: out };
}

function indexOfFirstPresent(values: ArrayLike<unknown>): number {
  for (let i = 0; i < values.length; i++) if (values[i] !== null && values[i] !== undefined) return i;
  return 0;
}

function isPlainRow(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);
}

function rowsToColumns(rows: unknown[], path: string): NormalizedColumns {
  const names: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!isPlainRow(row)) throw new ChartSpecError(`${path}[${i}]`, 'expected an object');
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) {
        seen.add(key);
        names.push(key);
      }
    }
  }
  return names.map((name) => {
    const values: unknown[] = new Array(rows.length);
    for (let i = 0; i < rows.length; i++) values[i] = (rows[i] as Record<string, unknown>)[name];
    return convertColumn(name, values, at(path, name));
  });
}

/**
 * Turns chart data into named columns, in key order. A `Float64Array` column is returned as the
 * same instance. Column lengths are not compared here; the Rust builder does that.
 * @param path where `input` sits in the spec, for error messages (`data`, `series[0].data`)
 * @throws ChartSpecError when the input is not an object or array of objects, or a value has the wrong type
 */
export function toColumns(input: DataInput, path: string): NormalizedColumns {
  if (Array.isArray(input)) return rowsToColumns(input, path);
  if (typeof input !== 'object' || input === null || ArrayBuffer.isView(input)) {
    throw new ChartSpecError(path, 'expected an object or an array of objects');
  }
  return Object.keys(input).map((name) => {
    const values: unknown = (input as Record<string, unknown>)[name];
    if (!isArrayLikeColumn(values)) throw new ChartSpecError(at(path, name), 'expected an array or typed array');
    return convertColumn(name, values, at(path, name));
  });
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * Copies `spec` and replaces every `data` property with `{ $data: <index> }`, collecting its columns
 * and its path. The input is not mutated; typed arrays, Dates and other non-plain values are shared, not cloned.
 */
export function extractData(spec: object): { spec: object; data: NormalizedColumns[]; paths: string[] } {
  const data: NormalizedColumns[] = [];
  const paths: string[] = [];

  function copy(value: unknown, path: string): unknown {
    if (Array.isArray(value)) return value.map((item, i) => copy(item, `${path}[${i}]`));
    if (!isPlainObject(value)) return value;
    const out: Record<string, unknown> = Object.getPrototypeOf(value) === null ? Object.create(null) : {};
    for (const key of Object.keys(value)) {
      const child = at(path, key);
      if (key === 'data') {
        const index = data.length;
        data.push(toColumns(value[key] as DataInput, child));
        paths.push(child);
        out[key] = { $data: index };
      } else {
        out[key] = copy(value[key], child);
      }
    }
    return out;
  }

  return { spec: copy(spec, '') as object, data, paths };
}
