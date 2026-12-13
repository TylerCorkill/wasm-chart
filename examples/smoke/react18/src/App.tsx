import { useState } from 'react';
import { hasHist } from './charts';
import { histogramSpec, lineSpec } from './spec';
import { WasmChartReact18 } from './WasmChartReact18';

export function App() {
  const [spec, setSpec] = useState(lineSpec);
  const [shown, setShown] = useState(true);
  const [last, setLast] = useState('-');
  return (
    <>
      {shown && <WasmChartReact18 id="line" spec={spec} onHover={(index) => setLast(String(index))} />}
      {hasHist && <WasmChartReact18 id="hist" spec={histogramSpec} />}
      <button id="update-title" onClick={() => setSpec({ ...lineSpec, title: 'Updated' })}>
        Update title
      </button>
      <button id="toggle" onClick={() => setShown((s) => !s)}>
        Toggle line
      </button>
      <output id="last-hover">{last}</output>
    </>
  );
}
