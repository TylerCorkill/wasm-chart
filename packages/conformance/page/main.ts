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
    fixturePage: {
      /** URLs the aliased glue specifier resolves to. */
      glueUrls: { canvas: string; gpu: string };
      /** The public entry of a package, imported from source. */
      loadPackage(pkg: 'canvas' | 'gpu'): Promise<typeof import('../../canvas/src/index.ts')>;
    };
  }
}

window.fixturePage = {
  glueUrls: { canvas: canvasGlueUrl, gpu: gpuGlueUrl },
  loadPackage: (pkg) => sources[pkg]() as Promise<typeof import('../../canvas/src/index.ts')>,
};
