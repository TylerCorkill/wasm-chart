import * as glue from '../wasm/canvas.js';
import { createLoader, VERSION, type InitOptions } from '@wasmchart/api';

const loader = /* @__PURE__ */ createLoader({
  defaultWasmUrl: () => new URL('./canvas.wasm', import.meta.url),
  glue,
});

/**
 * Loads the engine ahead of the first chart. Optional: charts load it on demand.
 * Pass `{ wasm }` to load the `.wasm` from somewhere other than next to this package;
 * that must happen before the first chart or `init()` call.
 */
export const init: (options?: InitOptions) => Promise<void> = loader.init;
export { VERSION, type InitOptions };
