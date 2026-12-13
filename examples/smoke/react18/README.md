# smoke app: react18

React 18 + Vite 8 with `@vitejs/plugin-react` and `@wasmchart/vite-plugin`. React 18 does not set properties or custom events on custom elements, so `src/WasmChartReact18.tsx` uses a ref: one effect adds and removes the `chart-hover` listener, another sets `el.spec` when the spec changes.

```sh
node scripts/smoke/run.mjs react18 --pkg canvas --charts both --trim on
```

Setup line: the ref pattern below; `src/wasm-chart.d.ts` declares the tag in `JSX.IntrinsicElements` (no props needed); `src/main.tsx` imports `@wasmchart/canvas/element`. The app uses this component as it is:

```tsx
import { useEffect, useRef } from 'react';

type Props = { id: string; spec: unknown; onHover?: (index: number) => void };

// React 18 sets neither properties nor custom events on custom elements, so a ref does both.
export function WasmChartReact18({ id, spec, onHover }: Props) {
  const ref = useRef<(HTMLElement & { spec: unknown }) | null>(null);
  const hover = useRef(onHover);
  hover.current = onHover;

  // Once: listen for chart-hover; the cleanup removes the listener when the component unmounts.
  useEffect(() => {
    const el = ref.current!;
    const listener = (e: Event) => hover.current?.((e as CustomEvent<{ index: number }>).detail.index);
    el.addEventListener('chart-hover', listener);
    return () => el.removeEventListener('chart-hover', listener);
  }, []);

  // On every spec change: set the property (JSX would turn an object into "[object Object]").
  useEffect(() => {
    ref.current!.spec = spec;
  }, [spec]);

  return <wasm-chart id={id} ref={ref} />;
}
```
