import { createChart, histogram, register } from '@wasmchart/canvas';

register(histogram);
const el = document.getElementById('chart');
if (el) createChart(el, { type: 'histogram', data: { values: [1, 2, 2, 3, 3, 3, 4, 4, 5] } });
