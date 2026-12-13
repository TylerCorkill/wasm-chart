// @docs toSVG
import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const chart = createChart(el, {
    type: 'line',
    title: 'Export me',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4], y: [1, 4, 2, 5, 3] } }],
  });
  const out = document.createElement('output');
  const print = () => {
    // `toSVG()` throws until the chart is built; after that it returns the chart as an SVG document.
    const svg = chart.toSVG();
    out.textContent = `toSVG() returned ${svg.length} characters, starting ${svg.slice(0, 40)}`;
  };
  // Wait for the engine to load, then print once.
  let tries = 0;
  const wait = () => {
    try {
      print();
    } catch (err) {
      out.textContent = tries++ > 600 ? `toSVG() failed: ${String(err)}` : 'loading the engine...';
      if (tries <= 600) requestAnimationFrame(wait);
    }
  };
  wait();
  el.closest('[data-live-example]')!.append(out);
  return chart;
}
