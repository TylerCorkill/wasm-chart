import { ChartSpecError } from '../errors';
import type { NormalizedColumns } from './columns';

/** The wasm-side dataset: opaque, owned by wasm memory. Call `free()` when done with it. */
export interface DataSetHandle {
  /** Number of rows (0 with no columns). */
  len(): number;
  /** Column names in insertion order. */
  names(): string[];
  free(): void;
}

/** What `ingest` uses of the wasm-bindgen glue module (`import * as glue from '<pkg>.js'`). */
export interface GlueExports {
  DataSetBuilder: new (path: string) => {
    add_f64(name: string, values: Float64Array): void;
    add_time(name: string, values: Float64Array): void;
    add_str(name: string, values: (string | null)[]): void;
    finish(): DataSetHandle;
    free(): void;
  };
}

function isWasmError(err: unknown): err is { path: string; message: string } {
  return (
    typeof err === 'object' &&
    err !== null &&
    typeof (err as { path?: unknown }).path === 'string' &&
    typeof (err as { message?: unknown }).message === 'string'
  );
}

/**
 * Copies `cols` into wasm memory (one copy per numeric column) and builds a `DataSet` there.
 * @param path where the data sits in the spec (`series[1].data`), prefixed to error paths
 * @throws ChartSpecError when the wasm side rejects the data, such as columns of different lengths
 */
export function ingest(wasm: GlueExports, cols: NormalizedColumns, path: string): DataSetHandle {
  const builder = new wasm.DataSetBuilder(path);
  let consumed = false; // `finish()` takes the builder, so it must not be freed after
  try {
    for (const col of cols) {
      if (col.kind === 'str') builder.add_str(col.name, col.values);
      else if (col.kind === 'f64') builder.add_f64(col.name, col.values);
      else builder.add_time(col.name, col.values);
    }
    consumed = true;
    return builder.finish();
  } catch (err) {
    if (isWasmError(err)) throw new ChartSpecError(err.path, err.message);
    throw err;
  } finally {
    if (!consumed) builder.free();
  }
}
