import { createChart, line, register } from '@wasmchart/canvas';

register(line);
createChart(document.getElementById('chart')!, {
  type: 'line',
  x: { field: 'x' },
  y: { field: 'y' },
  series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], y: [3, 1, 4, 1, 5, 9, 2, 6, 5, 3] } }],
});
