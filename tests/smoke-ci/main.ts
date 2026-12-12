// CI smoke page: loads both packages' wasm and probes the browser's graphics support.
// Writes one JSON object to #result once every probe has settled.
import { init as initCanvas } from '@wasmchart/canvas';
import { init as initGpu } from '@wasmchart/gpu';

interface Result {
  canvasInit: boolean;
  gpuInit: boolean;
  webgpuAdapter: boolean;
  webgl2: boolean;
  errors: string[];
}

async function probe(errors: string[], fn: () => Promise<boolean> | boolean): Promise<boolean> {
  try {
    return await fn();
  } catch (e) {
    errors.push(String(e));
    return false;
  }
}

async function main(): Promise<void> {
  const errors: string[] = [];
  const [canvasInit, gpuInit, webgpuAdapter, webgl2] = await Promise.all([
    probe(errors, async () => (await initCanvas(), true)),
    probe(errors, async () => (await initGpu(), true)),
    probe(errors, async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      return !!gpu && (await gpu.requestAdapter()) !== null;
    }),
    probe(errors, () => document.createElement('canvas').getContext('webgl2') !== null),
  ]);
  const result: Result = { canvasInit, gpuInit, webgpuAdapter, webgl2, errors };
  document.getElementById('result')!.textContent = JSON.stringify(result);
}

void main();
