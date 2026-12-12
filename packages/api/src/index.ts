/** Shared TypeScript API, bundled into @wasmchart/canvas and @wasmchart/gpu. */
export const VERSION = '0.0.0';

export { createLoader, type Glue, type InitOptions, type Loader } from './loader';
export { createChartFactory, type Chart, type MakeRenderer } from './create-chart';
