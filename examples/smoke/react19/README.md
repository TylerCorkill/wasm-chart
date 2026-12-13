# smoke app: react19

React 19 + Vite 8 with `@vitejs/plugin-react` and `@wasmchart/vite-plugin`. React 19 sets `spec` on `<wasm-chart>` as a property and `onchart-hover` as an event listener, so the tag needs no ref.

```sh
node scripts/smoke/run.mjs react19 --pkg canvas --charts both --trim on
```

Setup line: `src/wasm-chart.d.ts` declares the tag in React's `JSX.IntrinsicElements`; `src/main.tsx` imports `@wasmchart/canvas/element`.

```ts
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
```
