# smoke app: svelte

Svelte 5 + Vite 8 with `@sveltejs/vite-plugin-svelte` and `@wasmchart/vite-plugin`. `<wasm-chart {spec} onchart-hover={…}>` works as it is: Svelte sets `spec` as a property and `onchart-hover` as an event listener.

```sh
node scripts/smoke/run.mjs svelte --pkg canvas --charts both --trim on
```

Setup line: `src/wasm-chart.d.ts` adds `wasm-chart` to `SvelteHTMLElements` (from `svelte/elements`); `src/main.ts` imports `@wasmchart/canvas/element`. The spec is `$state.raw` so Svelte does not wrap it in a deep proxy.

```ts
declare module 'svelte/elements' {
  interface SvelteHTMLElements {
    'wasm-chart': HTMLAttributes<HTMLElement> & {
      spec?: unknown;
      'onchart-hover'?: (event: CustomEvent<{ index: number }>) => void;
    };
  }
}
```
