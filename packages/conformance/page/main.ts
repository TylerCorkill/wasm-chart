// The shared fixture page (X15). Specs open it and either import the raw test glue directly
// (`/packages/conformance/wasm/<pkg>.test.js`) or use `window.fixturePage` for the public API.
// The glue specifiers below go through the Vite alias in ../vite.config.ts, exactly like the
// ones inside packages/<pkg>/src, so each URL tells which glue the packages really get.
import canvasGlueUrl from '../wasm/canvas.js?url';
import gpuGlueUrl from '../wasm/gpu.js?url';

const sources = {
  // From source, never from dist: the alias only reaches the source's glue import.
  canvas: () => import('../../canvas/src/index.ts'),
  gpu: () => import('../../gpu/src/index.ts'),
};

declare global {
  interface Window {
    /** The wasm memory of the package last loaded with `fixturePage.loadPackage` (after its `init()`). */
    __wasmchartMemory: WebAssembly.Memory | undefined;
    fixturePage: {
      /** URLs the aliased glue specifier resolves to. */
      glueUrls: { canvas: string; gpu: string };
      /** The public entry of a package, imported from source. Also makes `window.__wasmchartMemory` that package's wasm memory. */
      loadPackage(pkg: 'canvas' | 'gpu'): Promise<typeof import('../../canvas/src/index.ts')>;
    };
  }
}

// The wasm memory of the page's one instance (the leak spec, WART-36). The packages import the
// glue through the alias to `<pkg>.test.js`; importing that same URL gives the same module, so
// its `fixture_memory()` reads the memory of the instance `init()` made.
let memoryOf: (() => WebAssembly.Memory) | undefined;
Object.defineProperty(window, '__wasmchartMemory', { get: () => memoryOf?.() });

window.fixturePage = {
  glueUrls: { canvas: canvasGlueUrl, gpu: gpuGlueUrl },
  loadPackage: async (pkg) => {
    const glue = (await import(/* @vite-ignore */ `/packages/conformance/wasm/${pkg}.test.js`)) as {
      fixture_memory(): WebAssembly.Memory;
    };
    memoryOf = () => glue.fixture_memory();
    return (await sources[pkg]()) as typeof import('../../canvas/src/index.ts');
  },
};
