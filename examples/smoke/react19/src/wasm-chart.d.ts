// Types `<wasm-chart>` for JSX. React 19 sets `spec` as a property and `onchart-hover` as an event listener.
import 'react';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'wasm-chart': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        spec?: unknown;
        'onchart-hover'?: (event: CustomEvent<{ index: number }>) => void;
      };
    }
  }
}
