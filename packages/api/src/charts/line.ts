import { defineChart } from '../define-chart';

/** The line chart. Pass it to `register()` before `createChart(el, { type: 'line', … })`. */
export const line = /*#__PURE__*/ defineChart('line', (wasm) => wasm.line_build, { a11yName: 'Line chart', marker: 'wasmchart:chart:line' });
