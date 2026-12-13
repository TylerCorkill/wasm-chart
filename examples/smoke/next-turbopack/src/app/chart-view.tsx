'use client';

import '@wasmchart/canvas/element';
import { useEffect, useRef } from 'react';
import './charts';
import { histogramSpec, lineSpec } from '../spec';

type Props = { id: string; spec: unknown };

// A ref sets the spec property after hydration (JSX would turn an object into "[object Object]").
function WasmChartReact18({ id, spec }: Props) {
  const ref = useRef<(HTMLElement & { spec: unknown }) | null>(null);

  useEffect(() => {
    ref.current!.spec = spec;
  }, [spec]);

  return <wasm-chart id={id} ref={ref} style={{ display: 'block', width: 600, height: 300 }} />;
}

export function ChartView({ hasHist }: { hasHist: boolean }) {
  return (
    <>
      <WasmChartReact18 id="line" spec={lineSpec} />
      {hasHist && <WasmChartReact18 id="hist" spec={histogramSpec} />}
    </>
  );
}
