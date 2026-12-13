# smoke app: next-turbopack

Next.js 16.5.0 (App Router) built with Turbopack and trimmed after the build by `wasmchart trim .next` (`@wasmchart/cli`). The route is a server component that imports `@wasmchart/canvas` and `@wasmchart/canvas/element` (server-safe, D10) and renders `data-server-import`. The `<wasm-chart>` elements are server-rendered by a `'use client'` child that sets `el.spec` in `useEffect` after hydration.

```sh
node scripts/smoke/run.mjs next-turbopack --pkg canvas --charts both --trim on
```

Setup lines: `"build": "next build --turbopack && node smoke-trim.mjs"` (`smoke-trim.mjs` records the wasm names, then runs `wasmchart trim .next`; skipped when `SMOKE_TRIM=off`); `next.config.mjs` aliases `./charts` with `turbopack.resolveAlias`; `src/app/wasm-chart.d.ts` types the tag. Start: `next start`.
