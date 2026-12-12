// Type tests (checked by `tsc --noEmit`, never run): the plan's example specs against the
// generated spec types, and the mistakes the types must reject.
import type { ColumnInput } from './data/columns';
import type { ChartSpec, HistogramSpec, LineSpec } from './generated/spec';

const t: Date[] = [new Date(0), new Date(1000)];
const ms = new Float64Array([120, 140]);

export const line: ChartSpec = {
  type: 'line',
  title: 'p95 latency',
  x: { field: 't', scale: 'time' },
  y: { field: 'ms', label: 'ms', zero: true },
  series: [
    { id: 'api', name: 'API', data: { t, ms } },
    { id: 'db', name: 'DB', data: [{ t: new Date(0), ms: 1 }] },
  ],
  curve: 'monotone',
};

export const histogram: ChartSpec = {
  type: 'histogram',
  data: { values: [1, 2, 3] },
  bins: { method: 'freedman-diaconis' },
  x: { label: 'Response time (ms)' },
  y: { label: 'Requests', normalize: 'count' },
};

// The shared and settled fields.
export const full: LineSpec = {
  theme: 'dark',
  tooltip: false,
  ariaLabel: 'Latency',
  title: 'x',
  legend: true,
  markers: false,
  x: { field: 't', scale: 'time', utc: true, grid: false },
  y: { field: 'ms', grid: false },
  series: [{ id: 'api', data: { t, ms }, color: '#E69F00', markers: true }],
  curve: 'step',
};

export const empty: LineSpec = { x: { field: 't' }, y: { field: 'ms' }, series: [] };

// Every `bins` form.
export const bins: HistogramSpec[] = [
  { data: { values: [1] }, bins: { count: 10 } },
  { data: { values: [1] }, bins: { width: 0.5 } },
  { data: { values: [1] }, bins: { thresholds: [0, 1, 2] } },
  { data: { values: [1] }, bins: { method: 'sturges' } },
];

// A column is whatever `ColumnInput` accepts.
export const column: ColumnInput = ms;

// @ts-expect-error a misspelt field
export const typo: LineSpec = { x: { field: 't' }, y: { field: 'ms' }, series: [], titel: 'x' };

// @ts-expect-error a wrong enum value
export const badCurve: LineSpec = { x: { field: 't' }, y: { field: 'ms' }, series: [], curve: 'smooth' };

// @ts-expect-error a wrong enum value in an axis
export const badScale: LineSpec = { x: { field: 't', scale: 'logg' }, y: { field: 'ms' }, series: [] };

// @ts-expect-error not a theme
export const badTheme: LineSpec = { theme: 'blue', x: { field: 't' }, y: { field: 'ms' }, series: [] };

// @ts-expect-error a misspelt field inside an axis
export const badAxis: LineSpec = { x: { field: 't', labell: 'x' }, y: { field: 'ms' }, series: [] };

// @ts-expect-error a bins object takes exactly one of its forms' keys, and `method` is a union
export const badBins: HistogramSpec = { data: { values: [1] }, bins: { method: 'median' } };

// @ts-expect-error `tooltip` is a boolean
export const badTooltip: LineSpec = { tooltip: 'no', x: { field: 't' }, y: { field: 'ms' }, series: [] };

// @ts-expect-error a histogram needs data
export const noData: HistogramSpec = { bins: { count: 3 } };
