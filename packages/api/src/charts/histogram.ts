import { defineChart } from '../define-chart';

/** The histogram chart. Pass it to `register()` before `createChart(el, { type: 'histogram', … })`. */
export const histogram = /*#__PURE__*/ defineChart('histogram', (wasm) => wasm.histogram_build, { a11yName: 'Histogram', marker: 'wasmchart:chart:histogram' });
