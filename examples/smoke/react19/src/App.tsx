import { useState } from 'react';
import { hasHist } from './charts';
import { histogramSpec, lineSpec } from './spec';

export function App() {
  const [spec, setSpec] = useState(lineSpec);
  const [shown, setShown] = useState(true);
  const [last, setLast] = useState('-');
  return (
    <>
      {shown && <wasm-chart id="line" spec={spec} onchart-hover={(e) => setLast(String(e.detail.index))} />}
      {hasHist && <wasm-chart id="hist" spec={histogramSpec} />}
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
