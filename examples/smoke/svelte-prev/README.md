# smoke app: svelte-prev

Svelte 4 (the previous major) + Vite 5.4 with `@sveltejs/vite-plugin-svelte` 3 and `@wasmchart/vite-plugin`. Same app as `svelte`, in Svelte 4 syntax: `on:chart-hover` and `on:click`, plain `let` state instead of runes, and `svelte.config.js` with `vitePreprocess` for `lang="ts"`.

Vite 5.4 is the newest Vite that `@sveltejs/vite-plugin-svelte` 3 (the newest plugin that supports Svelte 4) supports. It is outside `@wasmchart/vite-plugin`'s peer range (`^7 || ^8`), so `package.json` silences the warning: `pnpm.peerDependencyRules.allowedVersions` has `"@wasmchart/vite-plugin>vite": "5"` (D12).

```sh
node scripts/smoke/run.mjs svelte-prev --pkg canvas --charts both --trim on
```

Setup line: `src/wasm-chart.d.ts` declares the tag in `svelteHTML.IntrinsicElements`; `src/main.ts` imports `@wasmchart/canvas/element`.

```ts
declare namespace svelteHTML {
  interface IntrinsicElements {
    'wasm-chart': {
      spec?: unknown;
      id?: string;
      'on:chart-hover'?: (event: CustomEvent<{ index: number }>) => void;
    };
  }
}
```
