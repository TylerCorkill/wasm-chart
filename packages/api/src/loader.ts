import { registerInvalidate } from './text/fonts';

/** Options for `init()`. Identical in both packages. */
export interface InitOptions {
  /**
   * Where to load the engine's `.wasm` from, instead of the file next to the package.
   * A `string` is treated as a URL and passed to `fetch` unchanged.
   * Must be given before the first chart is created or `init()` is called.
   */
  wasm?: string | URL | Response | ArrayBuffer;
  /**
   * The GPU renderer's options (A4). `@wasmchart/gpu` only: `@wasmchart/canvas` ignores them and
   * prints warning W040 once.
   */
  gpu?: {
    /**
     * `'auto'` (default): WebGPU where the browser has it, else WebGL2. `'webgpu'` forces WebGPU:
     * `init` rejects when there is no adapter. `'webgl2'` forces WebGL2. Applies to the whole
     * page and is fixed by the first chart; a later value is ignored with warning W041.
     */
    backend?: 'auto' | 'webgpu' | 'webgl2';
  };
  /** `false` turns every warning off, `true` back on (D22). Errors are not affected. Default `true`. */
  warnings?: boolean;
}

/** The wasm-bindgen glue module namespace (`import * as glue from '<pkg>.js'`). */
export type Glue = {
  default(o: { module_or_path: WebAssembly.Module }): Promise<unknown>;
  text_measure_invalidate(): void;
};

export interface Loader<E extends Glue> {
  /** Starts loading (if not started) and resolves when the engine is ready. */
  init(options?: InitOptions): Promise<void>;
  /** Starts loading (if not started) and resolves to the initialised glue exports. */
  load(): Promise<E>;
}

const LOAD_FAILED = 'wasmchart: failed to load wasm:';
const INVALID_WASM = 'wasmchart: init({ wasm }) expects a string, URL, Response or ArrayBuffer';
const TOO_LATE = 'wasmchart: init({ wasm }) must be called before the first chart or init() call';

type WasmInput = NonNullable<InitOptions['wasm']>;

function isValidInput(v: unknown): v is WasmInput {
  return (
    typeof v === 'string' ||
    (typeof URL === 'function' && v instanceof URL) ||
    (typeof Response === 'function' && v instanceof Response) ||
    v instanceof ArrayBuffer
  );
}

function loadError(detail: string, cause: unknown): Error {
  return new Error(`${LOAD_FAILED} ${detail}`, { cause });
}

async function compileResponse(response: Response, input: string | URL | Response): Promise<WebAssembly.Module> {
  if (!response.ok) {
    const url = response.url || String(input instanceof Response ? '' : input);
    throw loadError(`HTTP ${response.status} ${response.statusText} (${url})`, response);
  }
  const type = response.headers.get('content-type') ?? '';
  if (type.startsWith('application/wasm') && typeof WebAssembly.compileStreaming === 'function') {
    // Keep a copy: if streaming compile is unsupported (TypeError) the body is read again.
    const fallback = response.clone();
    try {
      return await WebAssembly.compileStreaming(response);
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      return WebAssembly.compile(await fallback.arrayBuffer());
    }
  }
  return WebAssembly.compile(await response.arrayBuffer());
}

async function compile(input: WasmInput): Promise<WebAssembly.Module> {
  if (input instanceof ArrayBuffer) return WebAssembly.compile(input);
  if (typeof Response === 'function' && input instanceof Response) return compileResponse(input, input);
  const url = input as string | URL;
  return compileResponse(await fetch(url), url);
}

/**
 * Creates the per-package loader: one shared, lazily started wasm instance per page (D9).
 * Nothing is fetched and `defaultWasmUrl` is not called until `init()` or `load()` runs.
 */
export function createLoader<E extends Glue>(cfg: { defaultWasmUrl: () => URL; glue: E }): Loader<E> {
  let pending: Promise<E> | undefined;

  function start(input: WasmInput | undefined): Promise<E> {
    const run = (async () => {
      try {
        const module = await compile(input ?? cfg.defaultWasmUrl());
        await cfg.glue.default({ module_or_path: module });
        // Once per instance: `pending` is memoised, so this runs only on a successful start.
        registerInvalidate(() => cfg.glue.text_measure_invalidate());
        return cfg.glue;
      } catch (err) {
        if (err instanceof Error && err.message.startsWith(LOAD_FAILED)) throw err;
        const detail = err instanceof Error ? err.message : String(err);
        throw loadError(detail, err);
      }
    })();
    pending = run;
    // A failed attempt leaves no state behind, so the next call retries.
    run.catch(() => {
      if (pending === run) pending = undefined;
    });
    return run;
  }

  function load(): Promise<E> {
    return pending ?? start(undefined);
  }

  function init(options?: InitOptions): Promise<void> {
    const wasm = options?.wasm;
    if (wasm !== undefined) {
      if (!isValidInput(wasm)) return Promise.reject(new TypeError(INVALID_WASM));
      if (pending) return Promise.reject(new Error(TOO_LATE));
      return start(wasm).then(() => undefined);
    }
    return load().then(() => undefined);
  }

  return { init, load };
}
