'use client';

import { createChart, line, register } from '@wasmchart/canvas';
import { useEffect } from 'react';

export function Chart() {
  useEffect(() => {
    register(line);
    const el = document.getElementById('chart');
    if (!el) return;
    createChart(el, {
      type: 'line',
      // The ticket's spec omitted these; the shipped LineSpec requires the axis fields.
      x: { field: 'x' },
      y: { field: 'y' },
      series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], y: [3, 1, 4, 1, 5, 9, 2, 6, 5, 3] } }],
    });
    return () => {
      // No destroy() until WART-36: drop the canvas so a strict-mode re-run starts clean.
      el.replaceChildren();
    };
  }, []);
  return <div id="chart" style={{ width: 640, height: 400 }} />;
}
