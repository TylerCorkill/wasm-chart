import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  // The tooltip is plain DOM with the class `wasmchart-tooltip`. Three custom properties theme it.
  el.style.setProperty('--wasmchart-tooltip-bg', '#1f2328');
  el.style.setProperty('--wasmchart-tooltip-fg', '#ffffff');
  el.style.setProperty('--wasmchart-tooltip-border', '#d55e00');
  return createChart(el, {
    type: 'line',
    title: 'Hover for the tooltip',
    markers: true,
    x: { field: 'x' },
    y: { field: 'y' },
    series: [
      { id: 'a', name: 'Alpha', data: { x: [0, 1, 2, 3, 4, 5], y: [2, 5, 3, 6, 4, 7] } },
      { id: 'b', name: 'Beta', data: { x: [0, 1, 2, 3, 4, 5], y: [1, 2, 4, 3, 5, 4] } },
    ],
  });
}
