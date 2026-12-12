/** Shared TypeScript API, bundled into @wasmchart/canvas and @wasmchart/gpu. */
export const VERSION = '0.0.0';

export { createLoader, type Glue, type InitOptions, type Loader } from './loader';
export { createChartFactory, type MakeHandle } from './create-chart';
export type { Backend, Chart, DeepPartial } from './handle';
export { createInit, isSupported, probeCanvas2d, probeWebGl2, probeWebGpuAdapter } from './support';
export { registerHooks, type Hooks } from './hooks';
export { liveCharts, recoveryState, setRecoveryState, type RecoveryState } from './recovery';
export type {
  ChartItem,
  ChartLeaveEvent,
  ChartPointerEvent,
  HistogramBin,
  LineDatum,
} from './events';
export {
  defineChart,
  type BuildFn,
  type ChartDef,
  type WasmExports,
  type WasmHandle,
} from './define-chart';
export { getChart, register } from './registry';
export { histogram } from './charts/histogram';
export { line } from './charts/line';
export { setWarningsEnabled, warn, warnPage, type WarningEntry } from './warn';
export { defineElementFor, type ElementConfig, type WasmChartElement, type WasmChartEventMap } from './element';
export { ChartSpecError } from './errors';
export {
  extractData,
  toColumns,
  type ColumnInput,
  type DataInput,
  type NormalizedColumn,
  type NormalizedColumns,
} from './data/columns';
export { ingest, type DataSetHandle, type GlueExports } from './data/ingest';

export type * from './generated/spec';
