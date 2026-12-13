# smoke app: next-webpack

Next.js 16.5.0 (App Router) built with webpack (`next build --webpack`) and `@wasmchart/webpack-plugin`. The route is a server component that imports `@wasmchart/canvas` and `@wasmchart/canvas/element` (server-safe, D10) and renders `data-server-import`. The `<wasm-chart>` elements are server-rendered by a `'use client'` child that sets `el.spec` in `useEffect` after hydration.

```sh
node scripts/smoke/run.mjs next-webpack --pkg canvas --charts both --trim on
```

Setup lines: `next.config.mjs` adds `new WasmchartPlugin({ enabled })` in `webpack(config)` (the plugin skips the server compilers itself) and aliases `./charts$`; `src/app/wasm-chart.d.ts` types the tag; the client child assigns the spec through a ref (`src/app/chart-view.tsx`). Start: `next start`.
