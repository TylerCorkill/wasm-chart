import type { Glue } from './loader';

/**
 * The wasm-bindgen glue module of a package, as a chart sees it: `Glue` plus whatever exports
 * the build has, among them one `<type>_build` per chart.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WasmExports = Glue & Record<string, any>;

/** The wasm-side chart handle (`Handle` in the glue). */
export interface WasmHandle {
  /** Sets the CSS size and DPR of a fresh handle (first build, deferred build, type change). */
  set_size(cssW: number, cssH: number, dpr: number): void;
  /** Lays the built chart out again at a new CSS size and DPR (stages 6 and 7); `render()` draws it. */
  resize(cssW: number, cssH: number, dpr: number): void;
  /** Takes ownership of the datasets (from `ingest`). */
  set_datasets(sets: { free(): void }[]): void;
  /** Offers `ds` as the dataset of `slot`; it takes effect with the next successful `apply_spec`. Takes ownership. */
  replace_dataset(slot: number, ds: { free(): void }): void;
  /** Empties the dataset of `slot`; takes effect with the next successful `apply_spec`. */
  release_dataset(slot: number): void;
  /**
   * Re-enters the built chart at stage `from` (2 to 7) with a slotted spec. Validates first; throws
   * `{ path, message }` and changes nothing when the spec or the offered datasets are invalid.
   */
  apply_spec(spec: object, from: number): void;
  /** Like `apply_spec`, without counting a parse (for `setData`). */
  apply_spec_uncounted(spec: object, from: number): void;
  warnings(): { code: string; path: string; message: string }[];
  /** Throws when drawing fails. */
  render(): void;
  /** The renderer a gpu handle resolved, `'webgpu'` or `'webgl2'`. A canvas handle has no such method. */
  backend?(): string;
  /** Moves a gpu handle onto the page's new device after a loss (WART-40). A canvas handle has no such method. */
  gpu_rebind?(): void;
  /** The built chart as an SVG document. */
  to_svg(): string;
  /** What the pointer at (`x`, `y`), canvas-relative CSS px, is over: `null` for nothing (WART-38). */
  hit_test(x: number, y: number): unknown;
  /** An x value as a tooltip shows it. */
  format_x(v: number): string;
  /** A y value as a tooltip shows it. */
  format_y(v: number): string;
  free(): void;
}

/** A chart's `<type>_build` export: builds the chart on `handle` from `spec`, or throws `{ path, message }`. */
export type BuildFn = (handle: WasmHandle, spec: unknown) => void;

/** A chart type, as `defineChart` returns it. */
export interface ChartDef<T extends string = string> {
  readonly type: T;
  readonly getBuild: (wasm: WasmExports) => BuildFn;
  readonly a11yName: string;
  /** `wasmchart:chart:<type>`: the string the build-time trimming looks for (X4). It must be a string literal in the chart module, see `defineChart`. */
  readonly marker: `wasmchart:chart:${T}`;
}

/**
 * Defines a chart type. `type` equals the prefix of the chart's `<type>_build` wasm export and
 * `a11yName` is the chart's accessible name. Call it with a PURE annotation in a side-effect-free
 * module, so a chart nobody imports is tree-shaken together with its marker.
 *
 * X4: the build-time trimming finds used charts by scanning bundles for the literal text
 * `wasmchart:chart:<type>`. A bundler does not fold a template built at run time, so every chart
 * module passes the literal itself as `options.marker`; `defineChart` throws when it does not
 * equal `wasmchart:chart:<type>`. Without `marker` the same string is built here, which is fine
 * for tests but is NOT found by the trimming.
 */
export function defineChart<T extends string>(
  type: T,
  getBuild: (wasm: WasmExports) => BuildFn,
  options: { a11yName: string; marker?: `wasmchart:chart:${T}` },
): ChartDef<T> {
  const a11yName = options?.a11yName;
  if (typeof a11yName !== 'string' || a11yName.trim() === '') {
    throw new TypeError('wasmchart: defineChart requires a11yName');
  }
  const expected = `wasmchart:chart:${type}` as const;
  const marker = options.marker ?? expected;
  if (marker !== expected) {
    throw new TypeError(`wasmchart: defineChart marker must be '${expected}', got '${String(marker)}'`);
  }
  return Object.freeze({ type, getBuild, a11yName, marker });
}
