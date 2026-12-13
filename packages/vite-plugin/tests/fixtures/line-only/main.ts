import { createChart, line, register } from '@wasmchart/canvas';

register(line);
const el = document.getElementById('chart');
if (el) {
  // A diagonal through the centre of the plot: the plot centre is painted when the chart is drawn.
  const v = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  createChart(el, { type: 'line', x: { field: 'x' }, y: { field: 'y' }, series: [{ id: 'a', data: { x: v, y: v } }] });
}
