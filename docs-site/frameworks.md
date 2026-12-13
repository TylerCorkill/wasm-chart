# Frameworks

wasm-chart is framework-neutral: the [`<wasm-chart>` element](/wasm-chart-element) works in every framework as it is, and `createChart` works anywhere you can reach a DOM element. The snippets below are the smoke apps that CI builds and runs against the packed packages (`examples/smoke/`), included from their source files, so they cannot drift from what works. They show code only; every example in the rest of these docs is live.

In each app, an `import '@wasmchart/canvas/element'` defines the element, one module (`./charts`) registers the chart types, and the component sets `spec` as a JS property. The module that registers:

<<< @/../examples/smoke/react19/src/charts-both.ts

`./spec` in the snippets holds plain spec objects like the ones in [Line chart](/line-chart) and [Histogram](/histogram). Keep a spec in non-deep reactive state (`shallowRef`, `$state.raw`): the chart compares typed arrays by identity, and a deep reactive proxy breaks that. See [`<wasm-chart>` spec semantics](/element-spec-semantics).

## React 19

React 19 sets properties and custom events on custom elements, so `spec` and `onchart-hover` work as props.

<<< @/../examples/smoke/react19/src/main.tsx

<<< @/../examples/smoke/react19/src/App.tsx

<<< @/../examples/smoke/react19/src/wasm-chart.d.ts

## React 18

React 18 sets neither properties nor custom events on custom elements, so a ref does both: one effect adds and removes the listener, another sets `el.spec` when the spec changes.

<<< @/../examples/smoke/react18/src/main.tsx

<<< @/../examples/smoke/react18/src/WasmChartReact18.tsx

## Vue

<<< @/../examples/smoke/vue/src/main.ts

<<< @/../examples/smoke/vue/src/App.vue

## Svelte

<<< @/../examples/smoke/svelte/src/main.ts

<<< @/../examples/smoke/svelte/src/App.svelte

## Angular

Angular needs `CUSTOM_ELEMENTS_SCHEMA` for the tag and binds `spec` as a property.

<<< @/../examples/smoke/angular/src/main.ts

<<< @/../examples/smoke/angular/src/app.ts

<<< @/../examples/smoke/angular/src/app.html

## Next.js

A server component can import `@wasmchart/canvas` (it is [safe to import on the server](/caveats#server-import)), but charts draw only in the browser: a client component sets `spec` after hydration.

<<< @/../examples/smoke/next-webpack/src/app/page.tsx

<<< @/../examples/smoke/next-webpack/src/app/chart-view.tsx

## Nuxt

<<< @/../examples/smoke/nuxt/src/pages/index.vue

## SvelteKit

<<< @/../examples/smoke/sveltekit/src/routes/+page.svelte

To shrink the wasm in these apps, see [Trimming the wasm](/trimming).
