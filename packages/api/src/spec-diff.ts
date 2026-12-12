// Spec merging and the pipeline stage a spec change re-enters at (WART-36, A5). Internal: not
// exported from the packages' entry points. WART-42 reuses `firstAffectedStage`.
import type { ChartSpec } from './generated/spec';

/**
 * Pipeline stages (plan: "Developer API"), mirrored by hand from `wasmchart_core::charts::stage`.
 * Stage 8 (render) is not a spec change's concern.
 */
export const Stage = {
  Validate: 2,
  Ingest: 3,
  Transform: 4,
  Scales: 5,
  Layout: 6,
  Marks: 7,
} as const;

/** A stage a re-entry can start at. */
export type EntryStage = 2 | 3 | 4 | 5 | 6 | 7;

export type AffectedStage = EntryStage | 'none' | 'rebuild';

/** Plain objects only: typed arrays, arrays, Dates and class instances are leaves. */
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function merge(current: unknown, partial: unknown, key?: string): unknown {
  // `data` is a leaf: taken whole, never merged into (and never copied).
  if (key === 'data' || !isPlainObject(partial)) return partial;
  const base = isPlainObject(current) ? current : {};
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(base)) out[k] = base[k];
  for (const k of Object.keys(partial)) {
    const value = partial[k];
    if (value === undefined) {
      delete out[k];
    } else if (isPlainObject(value) && k !== 'data') {
      out[k] = merge(out[k], value, k);
    } else {
      out[k] = value;
    }
  }
  return out;
}

/**
 * Deep-merges `partial` into `current` and returns a new spec; neither input is changed.
 * Plain objects merge key by key; arrays and typed arrays replace the old value whole; a key
 * set to `undefined` is removed; `null` is a plain value; anything under a `data` key is taken
 * whole and never merged into or cloned.
 */
export function mergeSpec(current: ChartSpec, partial: object): ChartSpec {
  return merge(current, partial) as ChartSpec;
}

/** Deep equality for everything except `data`, which is compared by identity (A5). */
function equal(a: unknown, b: unknown, key?: string): boolean {
  if (key === 'data') return a === b;
  if (Object.is(a, b)) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || a.constructor !== b.constructor) return false;
    const x = a as unknown as ArrayLike<unknown>;
    const y = b as unknown as ArrayLike<unknown>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => equal(v, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) if (!equal(a[k], b[k], k)) return false;
    return true;
  }
  return false;
}

/** Stage of each key under `x` / `y`. */
const AXIS_KEYS: Record<string, EntryStage | 'none'> = {
  field: Stage.Transform,
  normalize: Stage.Transform,
  scale: Stage.Scales,
  utc: Stage.Scales,
  zero: Stage.Scales,
  label: Stage.Layout,
  grid: Stage.Layout,
};

/** Stage of each key under `series[i]` other than `id` and `data`. */
const SERIES_KEYS: Record<string, EntryStage | 'none'> = {
  name: Stage.Layout,
  markers: Stage.Marks,
  color: Stage.Marks,
};

/** Stage of each top-level key that is a single value (the table in the ticket). */
const TOP_KEYS: Record<string, EntryStage | 'none'> = {
  data: Stage.Ingest,
  bins: Stage.Transform,
  title: Stage.Layout,
  legend: Stage.Layout,
  theme: Stage.Layout,
  curve: Stage.Marks,
  markers: Stage.Marks,
  tooltip: 'none',
  ariaLabel: 'none',
};

type Acc = { min: EntryStage | undefined };

function note(acc: Acc, stage: EntryStage | 'none'): void {
  if (stage !== 'none' && (acc.min === undefined || stage < acc.min)) acc.min = stage;
}

function asRecord(v: unknown): Record<string, unknown> {
  return isPlainObject(v) ? v : {};
}

function axisStage(prev: unknown, next: unknown, acc: Acc): void {
  if (equal(prev, next)) return;
  const p = asRecord(prev);
  const n = asRecord(next);
  for (const k of new Set([...Object.keys(p), ...Object.keys(n)])) {
    if (equal(p[k], n[k], k)) continue;
    note(acc, AXIS_KEYS[k] ?? Stage.Validate);
  }
}

function seriesStage(prev: unknown, next: unknown, acc: Acc): void {
  if (equal(prev, next)) return;
  if (!Array.isArray(prev) || !Array.isArray(next)) {
    note(acc, Stage.Transform);
    // Data of series that came from nowhere is new.
    if (Array.isArray(next) && next.some((s) => isPlainObject(s) && s['data'] !== undefined)) note(acc, Stage.Ingest);
    return;
  }
  const idOf = (s: unknown): unknown => (isPlainObject(s) ? s['id'] : undefined);
  const sameIds = prev.length === next.length && prev.every((s, i) => idOf(s) === idOf(next[i]));
  if (!sameIds) note(acc, Stage.Transform);
  const before = new Map<unknown, Record<string, unknown>>();
  const known = new Set<unknown>();
  for (const s of prev) {
    const id = idOf(s);
    if (!before.has(id)) before.set(id, asRecord(s));
    known.add(asRecord(s)['data']);
  }
  for (const s of next) {
    const cur = asRecord(s);
    const old = before.get(idOf(s));
    if (old === undefined) {
      // An added series: its data is new unless it is one the chart already has.
      if (cur['data'] !== undefined && !known.has(cur['data'])) note(acc, Stage.Ingest);
      for (const k of Object.keys(cur)) if (k !== 'id' && k !== 'data' && !(k in SERIES_KEYS)) note(acc, Stage.Validate);
      continue;
    }
    for (const k of new Set([...Object.keys(old), ...Object.keys(cur)])) {
      if (k === 'id' || equal(old[k], cur[k], k)) continue;
      if (k === 'data') note(acc, Stage.Ingest);
      else note(acc, SERIES_KEYS[k] ?? Stage.Validate);
    }
  }
}

/**
 * The earliest pipeline stage that must run again to turn a chart built from `prev` into one
 * built from `next`: `'rebuild'` when `type` differs; `'none'` when nothing that draws changed
 * (also when only `tooltip` / `ariaLabel` did); otherwise the minimum stage over the changed
 * keys. A key the table does not know is stage 2, a full pass. Everything under `data` and
 * `series[i].data` is compared by identity, so a new array with equal contents is new data.
 */
export function firstAffectedStage(prev: ChartSpec, next: ChartSpec): AffectedStage {
  const p = prev as unknown as Record<string, unknown>;
  const n = next as unknown as Record<string, unknown>;
  if (p['type'] !== n['type']) return 'rebuild';
  const acc: Acc = { min: undefined };
  for (const k of new Set([...Object.keys(p), ...Object.keys(n)])) {
    if (k === 'type') continue;
    if (k === 'series') {
      seriesStage(p[k], n[k], acc);
    } else if (k === 'x' || k === 'y') {
      axisStage(p[k], n[k], acc);
    } else if (!equal(p[k], n[k], k)) {
      note(acc, TOP_KEYS[k] ?? Stage.Validate);
    }
  }
  return acc.min ?? 'none';
}
