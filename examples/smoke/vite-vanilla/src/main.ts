import { drawCharts } from './charts';

// A test hook: the smoke spec reads the chart handles from here.
(window as unknown as { __charts: unknown[] }).__charts = drawCharts();
