// Types `<wasm-chart>` for JSX. React 18 only needs the tag: the spec and the listener go through a ref
// (see WasmChartReact18.tsx).
import 'react';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'wasm-chart': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement>;
    }
  }
}
