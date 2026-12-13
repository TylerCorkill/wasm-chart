// A stand-in for @wasmchart/gpu: references its wasm like the real package and carries the chart markers.
// The test writes `gpu.wasm` next to a copy of this file.
export const wasmUrl = new URL('./gpu.wasm', import.meta.url).href;
export const line = { marker: 'wasmchart:chart:line' };
export const histogram = { marker: 'wasmchart:chart:histogram' };
