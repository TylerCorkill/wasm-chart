# @wasmchart/webpack-plugin

A webpack 5 plugin that removes the charts your app does not use from `canvas.wasm` / `gpu.wasm`. A line-only app ships a wasm file with no histogram code.

webpack 5 only (peer `webpack@^5.0.0`). Next.js built with webpack works too; for Next.js with Turbopack use `wasmchart trim` from `@wasmchart/cli`.

## Setup

CommonJS config:

```js
// webpack.config.js
const WasmchartPlugin = require('@wasmchart/webpack-plugin');

module.exports = { plugins: [new WasmchartPlugin()] };
```

ESM config:

```js
// webpack.config.mjs
import WasmchartPlugin from '@wasmchart/webpack-plugin';

export default { plugins: [new WasmchartPlugin()] };
```

Next.js with webpack (`next build --webpack`). The plugin skips server compilers (`isServer`, the `server` and `edge-server` names), so it is safe to add in every compilation:

```js
// next.config.js
const WasmchartPlugin = require('@wasmchart/webpack-plugin');

module.exports = {
  webpack(config, { isServer }) {
    if (!isServer) config.plugins.push(new WasmchartPlugin());
    return config;
  },
};
```

## What it does

In a production build it looks for the `canvas.wasm` or `gpu.wasm` asset of `@wasmchart/canvas` / `@wasmchart/gpu` (matched by the asset's `sourceFilename`), finds the charts your bundle uses from their `wasmchart:chart:<type>` markers, and removes the other charts' `<type>_build` exports and the code only they reach. The trimmed file is renamed to `canvas-<hash>.wasm` (`gpu-<hash>.wasm`) and every reference in `.js`, `.mjs`, `.html`, `.css` and `.json` assets is rewritten, so the name changes in every configuration and no stale cached file is served. Source maps are not rewritten. When nothing can be removed (every chart is used, as with `@wasmchart/canvas/auto`), the asset is left as it is.

The plugin does nothing, and the output is byte-identical to a build without it, when:

- `mode` is not `production`;
- the compiler is named `server` or `edge-server`, or its `target` contains `node` or `electron-main`;
- it is a child compilation;
- `enabled` is `false`.

If trimming fails, the build still passes: the assets are untouched and a webpack warning `[wasmchart] trimming skipped: <reason>` is added.

Not handled: `experiments.asyncWebAssembly` (wasm imported as a module), webpack 4, Rspack.

## Options

| Option | Default | |
|---|---|---|
| `enabled` | `true` | `false` turns the plugin off. |
| `verbose` | `false` | Logs which wasm was found, the removed charts and the gzipped size before and after, through the webpack logger `wasmchart` (`infrastructureLogging: { level: 'info' }` or `stats.logging`). |

`binaryen` is a dependency of this package, pinned to the exact version `@wasmchart/trim` uses.
