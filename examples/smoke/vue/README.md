# smoke app: vue

Vue 3 + Vite 8 with `@vitejs/plugin-vue` and `@wasmchart/vite-plugin`. `<wasm-chart :spec="spec" @chart-hover="…" />` works as it is: Vue sets `spec` as a property and `@chart-hover` as an event listener.

```sh
node scripts/smoke/run.mjs vue --pkg canvas --charts both --trim on
```

Setup line: `vite.config.ts` passes `template.compilerOptions.isCustomElement: (tag) => tag === 'wasm-chart'` to the Vue plugin; `src/env.d.ts` adds `wasm-chart` to `GlobalComponents`; `src/main.ts` imports `@wasmchart/canvas/element`. The spec is a `shallowRef` so Vue does not wrap it in a deep proxy.

```ts
declare module 'vue' {
  interface GlobalComponents {
    'wasm-chart': new () => {
      $props: HTMLAttributes & { spec?: unknown; onChartHover?: (event: CustomEvent<{ index: number }>) => void };
    };
  }
}
```
