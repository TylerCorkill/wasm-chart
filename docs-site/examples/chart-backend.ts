// @docs backend
import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const chart = createChart(el, {
    type: 'line',
    title: 'Which backend?',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4], y: [2, 3, 1, 4, 3] } }],
  });
  const out = document.createElement('output');
  out.textContent = 'chart.backend: null (not loaded yet)';
  // `backend` is null until the engine has loaded, then 'canvas2d' here ('webgpu' or 'webgl2' with @wasmchart/gpu).
  const poll = () => {
    out.textContent = `chart.backend: ${JSON.stringify(chart.backend)}`;
    if (chart.backend === null) requestAnimationFrame(poll);
  };
  poll();
  el.closest('[data-live-example]')!.append(out);
  return chart;
}
