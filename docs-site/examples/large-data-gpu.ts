// The one-line change from the canvas package: the import. Same API, same spec.
import { createChart, init, line, register } from '@wasmchart/gpu';

export function mount(el: HTMLElement) {
  register(line);
  // `gpu.backend` picks the renderer: 'auto' (WebGPU where present, else WebGL2), 'webgpu' or 'webgl2'.
  // It must be set before the first chart; this is also the only package where `gpu` has an effect.
  void init({ gpu: { backend: 'auto' } });
  const n = 200_000;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = i;
    y[i] = Math.sin(i / 2000) * 50 + Math.sin(i / 37) * 5 + Math.cos(i / 300) * 20;
  }
  const chart = createChart(el, {
    type: 'line',
    title: '200,000 points on @wasmchart/gpu',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'signal', data: { x, y } }],
  });
  const out = document.createElement('output');
  const poll = () => {
    out.textContent = `@wasmchart/gpu, backend: ${JSON.stringify(chart.backend)}`;
    if (chart.backend === null) requestAnimationFrame(poll);
  };
  poll();
  el.closest('[data-live-example]')!.append(out);
  return chart;
}
