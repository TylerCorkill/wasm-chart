// Types `<wasm-chart>` for Svelte 5 templates: `spec` and the `onchart-hover` listener.
import type { HTMLAttributes } from 'svelte/elements';

declare module 'svelte/elements' {
  interface SvelteHTMLElements {
    'wasm-chart': HTMLAttributes<HTMLElement> & {
      spec?: unknown;
      'onchart-hover'?: (event: CustomEvent<{ index: number }>) => void;
    };
  }
}
