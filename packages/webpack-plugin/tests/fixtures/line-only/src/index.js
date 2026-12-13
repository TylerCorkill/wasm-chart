import { createChart, line, register } from '@wasmchart/canvas';

register(line);
createChart(document.getElementById('chart'), {
  type: 'line',
  x: { field: 'x' },
  y: { field: 'y' },
  series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4], y: [5, 5, 5, 5, 5] } }],
});
