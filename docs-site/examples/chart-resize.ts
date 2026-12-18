// @docs resize
import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const chart = createChart(el, {
    type: 'line',
    title: 'Follows its container',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4, 5, 6], y: [1, 3, 2, 5, 4, 6, 5] } }],
  });
  const out = document.createElement('output');
  const bar = document.createElement('div');
  bar.className = 'live-example-controls';
  for (const width of ['100%', '60%']) {
    const button = document.createElement('button');
    button.textContent = `Width ${width}`;
    button.addEventListener('click', () => {
      el.style.width = width;
      // The chart follows a resize by itself; `resize()` measures again and redraws at once,
      // for containers whose size changes without a resize being reported.
      chart.resize();
      out.textContent = `container is ${el.clientWidth} x ${el.clientHeight} CSS px`;
    });
    bar.append(button);
  }
  const host = el.closest('[data-live-example]')!;
  host.append(bar, out);
  return chart;
}
