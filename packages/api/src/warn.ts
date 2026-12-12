// The shared warning sink (X1, D22). Every chart warning, from Rust or from JS, prints through
// `warn`, in every build, once per chart and line. WART-39 adds `warnPage` here.

/** A warning as Rust reports it: `code` is `Wnnn`, `path` may be empty. */
export interface WarningEntry {
  code: string;
  path: string;
  message: string;
}

let enabled = true;
const printed = new WeakMap<object, Set<string>>();
const pagePrinted = new Set<string>();

/**
 * Prints `[wasmchart Wnnn] message` with `console.warn`, once per page: the same line is not
 * printed twice. Nothing is printed, and nothing remembered, while warnings are off.
 * Returns whether this call printed the line.
 */
export function warnPage(code: string, message: string): boolean {
  if (!enabled) return false;
  const line = `[wasmchart ${code}] ${message}`;
  if (pagePrinted.has(line)) return false;
  pagePrinted.add(line);
  console.warn(line);
  return true;
}

/** Turns all warning output on or off (`init({ warnings: false })`, WART-39). On by default. */
export function setWarningsEnabled(on: boolean): void {
  enabled = on;
}

/**
 * Prints `[wasmchart Wnnn] path: message` (or `[wasmchart Wnnn] message` for an empty path) with
 * `console.warn`. A line already printed for this `chart` is not printed again, so a rebuild
 * does not repeat it. `chart` is the object `createChart` returned.
 */
export function warn(chart: object, { code, path, message }: WarningEntry): void {
  if (!enabled) return;
  const line = path === '' ? `[wasmchart ${code}] ${message}` : `[wasmchart ${code}] ${path}: ${message}`;
  let seen = printed.get(chart);
  if (seen === undefined) printed.set(chart, (seen = new Set()));
  if (seen.has(line)) return;
  seen.add(line);
  console.warn(line);
}
