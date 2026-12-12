import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

// The shared fixture page (X15), served on port 4174.
//
// The server root is the repo root, so a spec can import `/packages/conformance/wasm/<pkg>.test.js`,
// `/packages/api/src/...` and fetch `/tests/fixtures/...` from the same origin. `/` serves the page.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PAGE = '/packages/conformance/page/index.html';

const servePageAtRoot: Plugin = {
  name: 'conformance-page-at-root',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (req.url === '/' || req.url === '/index.html') req.url = PAGE;
      next();
    });
  },
};

export default defineConfig({
  root: repoRoot,
  cacheDir: resolve(repoRoot, 'node_modules/.vite-conformance'),
  server: { port: 4174, strictPort: true, fs: { allow: [repoRoot] } },
  plugins: [servePageAtRoot],
  // Public-API tests (X7): the packages are imported from source, and the generated glue they
  // import (`../wasm/<pkg>.js`, the release glue) is swapped for the matching test glue, so a
  // release glue is never paired with a test wasm. A `?url` suffix is kept.
  resolve: {
    alias: [
      {
        find: /^\.\.\/wasm\/(canvas|gpu)\.js(\?.*)?$/,
        replacement: `${repoRoot}/packages/conformance/wasm/$1.test.js$2`,
      },
    ],
  },
  // Pre-bundling would move the sources the specs import.
  optimizeDeps: { noDiscovery: true },
});
