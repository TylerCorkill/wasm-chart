// Types `<wasm-chart>` for JSX; the spec is set through a ref (see chart-view.tsx).
import 'react';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'wasm-chart': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement>;
    }
  }
}
