import { createChart, histogram, register } from '@wasmchart/canvas';

register(histogram);
createChart(document.getElementById('chart')!, {
  type: 'histogram',
  data: { values: [1, 2, 2, 3, 3, 3, 4, 4, 4, 4, 5, 5, 6, 7, 7, 8] },
});
