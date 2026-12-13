// Types `<wasm-chart>` for Vue templates (Volar): `spec` and the `chart-hover` listener.
import type { HTMLAttributes } from 'vue';

declare module 'vue' {
  interface GlobalComponents {
    'wasm-chart': new () => {
      $props: HTMLAttributes & { spec?: unknown; onChartHover?: (event: CustomEvent<{ index: number }>) => void };
    };
  }
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<object, object, unknown>;
  export default component;
}
