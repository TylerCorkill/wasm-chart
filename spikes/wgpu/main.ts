// WART-7 spike page: clears two canvases through one wgpu device, on WebGPU or (with
// ?backend=webgl2) WebGL2. Imports the generated glue directly; the spike_ exports are not
// re-exported by @wasmchart/gpu.
import init, {
  spike_gpu_clear,
  spike_gpu_device_count,
  spike_gpu_init,
  spike_gpu_try_direct_gl,
} from '../../packages/gpu/wasm/gpu.js';

const status = document.getElementById('status')!;

async function main(): Promise<void> {
  await init({ module_or_path: new URL('../../packages/gpu/wasm/gpu.wasm', import.meta.url) });
  const forceWebgl2 = new URLSearchParams(location.search).get('backend') === 'webgl2';
  const backend = await spike_gpu_init(forceWebgl2);
  const c1 = document.getElementById('c1') as HTMLCanvasElement;
  const c2 = document.getElementById('c2') as HTMLCanvasElement;
  // On WebGL2, record whether a canvas with its own WebGL context could share the GL device.
  // A throwaway canvas is used so the visible ones keep their bitmaprenderer context.
  const direct = spike_gpu_try_direct_gl(document.createElement('canvas'));
  spike_gpu_clear(c1, 1, 0, 0, 1);
  spike_gpu_clear(c2, 0, 0, 1, 1);
  const lines = [`backend: ${backend}`, `devices: ${spike_gpu_device_count()}`];
  if (direct !== undefined) lines.push(`direct-gl-sharing: ${direct}`);
  status.textContent = lines.join('\n');
}

main().catch((e: unknown) => {
  status.textContent = `error: ${e instanceof Error ? e.message : String(e)}`;
  throw e;
});
