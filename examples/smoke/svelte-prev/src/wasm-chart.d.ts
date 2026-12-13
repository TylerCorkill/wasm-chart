// Types `<wasm-chart>` for Svelte 4 templates: `spec` and the `on:chart-hover` listener.
declare namespace svelteHTML {
  interface IntrinsicElements {
    'wasm-chart': {
      spec?: unknown;
      id?: string;
      'on:chart-hover'?: (event: CustomEvent<{ index: number }>) => void;
    };
  }
}
