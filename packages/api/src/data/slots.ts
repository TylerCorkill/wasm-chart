// Data slots (X3, WART-36): which dataset in Rust a spec's data objects stand for, kept stable
// across updates so only data whose identity changed is ingested again. Internal.
import { isPlainObject } from '../spec-diff';

/** One data object found in a spec, in `extractData`'s traversal order. */
interface Occurrence {
  path: string;
  obj: unknown;
}

/** What a call must do to take the chart from its current slots to those of a new spec. */
export interface SlotPlan {
  /** The spec with every `data` replaced by `{ $data: slot }`. */
  slotted: object;
  /** The slot table after the call: the user's data object per slot, `null` for a free slot. */
  table: (unknown | null)[];
  /** Data objects to ingest, with the slot each goes to and where it sits in the spec. */
  ingests: { slot: number; obj: unknown; path: string }[];
  /** Slots nothing refers to any more, whose datasets can be emptied. */
  releases: number[];
}

function at(path: string, key: string): string {
  return path === '' ? key : `${path}.${key}`;
}

/** Every `data` value in `spec`, found the way `extractData` finds them. */
function occurrences(spec: object): Occurrence[] {
  const found: Occurrence[] = [];
  function walk(value: unknown, path: string): void {
    if (Array.isArray(value)) {
      value.forEach((item, i) => walk(item, `${path}[${i}]`));
    } else if (isPlainObject(value)) {
      for (const key of Object.keys(value)) {
        const child = at(path, key);
        if (key === 'data') found.push({ path: child, obj: value[key] });
        else walk(value[key], child);
      }
    }
  }
  walk(spec, '');
  return found;
}

/**
 * Plans the slots of `spec`. A data object already in `table` keeps its slot (and is not
 * ingested again); every other one gets a free slot, preferring the lowest. A path in `forced`
 * always gets a slot of its own and is ingested even if its object is in the table (`setData`).
 * Nothing is changed: the caller commits `table` once the call has succeeded.
 */
export function planSlots(spec: object, table: readonly (unknown | null)[], forced?: ReadonlySet<string>): SlotPlan {
  const found = occurrences(spec);
  const assigned: number[] = new Array<number>(found.length).fill(-1);
  const used = new Set<number>();
  found.forEach((o, i) => {
    if (forced?.has(o.path)) return;
    const slot = table.indexOf(o.obj);
    if (slot >= 0 && o.obj !== null) {
      assigned[i] = slot;
      used.add(slot);
    }
  });

  const next = table.slice();
  const ingests: SlotPlan['ingests'] = [];
  const fresh = new Map<unknown, number>();
  let cursor = 0;
  found.forEach((o, i) => {
    if (assigned[i] !== -1) return;
    const shared = forced?.has(o.path) === true ? undefined : fresh.get(o.obj);
    if (shared !== undefined) {
      assigned[i] = shared;
      return;
    }
    while (used.has(cursor)) cursor++;
    used.add(cursor);
    assigned[i] = cursor;
    if (forced?.has(o.path) !== true) fresh.set(o.obj, cursor);
    next[cursor] = o.obj;
    ingests.push({ slot: cursor, obj: o.obj, path: o.path });
  });

  const releases: number[] = [];
  for (let slot = 0; slot < next.length; slot++) {
    if (used.has(slot)) continue;
    if (next[slot] !== null && next[slot] !== undefined) releases.push(slot);
    next[slot] = null;
  }
  for (let slot = 0; slot < next.length; slot++) next[slot] ??= null;

  let n = 0;
  function copy(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(copy);
    if (!isPlainObject(value)) return value;
    const out: Record<string, unknown> = Object.getPrototypeOf(value) === null ? Object.create(null) : {};
    for (const key of Object.keys(value)) {
      out[key] = key === 'data' ? { $data: assigned[n++] } : copy(value[key]);
    }
    return out;
  }
  return { slotted: copy(spec) as object, table: next, ingests, releases };
}
