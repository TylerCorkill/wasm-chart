import { line as canvasLine, wasmUrl as canvasUrl } from '@wasmchart/canvas';
import { line as gpuLine, wasmUrl as gpuUrl } from '@wasmchart/gpu';

console.log(canvasUrl, gpuUrl, canvasLine.marker, gpuLine.marker);
