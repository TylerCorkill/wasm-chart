import { createChart, line, register } from '@wasmchart/canvas';
import { lineSpec } from './spec';

register(line);

export function drawCharts() {
  return [createChart(document.getElementById('line-chart')!, lineSpec as never)];
}
