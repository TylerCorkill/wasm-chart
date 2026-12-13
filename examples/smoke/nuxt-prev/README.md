# smoke app: nuxt-prev

Nuxt 3.21.11 (the previous major) with `@wasmchart/vite-plugin`. `src/pages/index.vue` imports `@wasmchart/canvas` and `@wasmchart/canvas/element` in `<script setup>` (server-safe, D10), renders `data-server-import` and the `<wasm-chart>` elements on the server, and sets `el.spec` in `onMounted`.

```sh
node scripts/smoke/run.mjs nuxt-prev --pkg canvas --charts both --trim on
```

Setup lines: `nuxt.config.ts` sets `srcDir: 'src'`, `vue.compilerOptions.isCustomElement: (tag) => tag === 'wasm-chart'` and `vite: { plugins: [wasmchart({ enabled })] }` plus the `./charts` alias. The spec is assigned client-side only (`onMounted`). Start: `node .output/server/index.mjs`.
