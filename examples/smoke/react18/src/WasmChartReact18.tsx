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
