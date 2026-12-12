/** Shared TypeScript API, bundled into @wasmchart/canvas and @wasmchart/gpu. */
export const VERSION = '0.0.0';

export { createLoader, type Glue, type InitOptions, type Loader } from './loader';
export { createChartFactory, type Chart, type MakeRenderer } from './create-chart';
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
