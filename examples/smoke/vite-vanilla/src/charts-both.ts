import { createChart, histogram, line, register } from '@wasmchart/canvas';
import { histogramSpec, lineSpec } from './spec';

register(line);
register(histogram);

export function drawCharts() {
  return [
    createChart(document.getElementById('line-chart')!, lineSpec as never),
    createChart(document.getElementById('histogram-chart')!, histogramSpec as never),
  ];
}
