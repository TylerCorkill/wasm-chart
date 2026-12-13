# smoke app: sveltekit-prev

SvelteKit 2.70.4 (the previous major; Svelte 5, Vite 8) with `@sveltejs/adapter-node` and `@wasmchart/vite-plugin`. `src/routes/+page.svelte` imports `@wasmchart/canvas` and `@wasmchart/canvas/element` at module level (server-safe, D10), renders `data-server-import` and the `<wasm-chart>` elements on the server, and sets `el.spec` in `onMount`.

```sh
node scripts/smoke/run.mjs sveltekit-prev --pkg canvas --charts both --trim on
```

Setup lines: `vite.config.ts` passes `adapter: adapter()` to `sveltekit()` (there is no `svelte.config.js`: SvelteKit 3 dropped it, SvelteKit 2.62+ reads the Vite config too) and lists `wasmchart({ enabled })` after it and aliases `./charts`; `src/wasm-chart.d.ts` types the tag. The spec is assigned client-side only (`onMount`; no runes, so the route file is the same for both SvelteKit majors). Start: `node build`.
