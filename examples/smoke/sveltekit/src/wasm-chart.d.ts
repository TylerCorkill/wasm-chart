// Types `<wasm-chart>` for Svelte templates.
import type { HTMLAttributes } from 'svelte/elements';

declare module 'svelte/elements' {
  interface SvelteHTMLElements {
    'wasm-chart': HTMLAttributes<HTMLElement>;
  }
}
