import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const chart = createChart(el, {
    type: 'line',
    title: 'Monthly sales',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3], y: [4, 6, 5, 8] } }],
  });
  const out = document.createElement('output');
  // The canvas name: `ariaLabel`, else `title`, else "Line chart" / "Histogram".
  const show = () => {
    out.textContent = `canvas aria-label: ${JSON.stringify(el.querySelector('canvas')?.getAttribute('aria-label') ?? null)}`;
  };
  show();
  const bar = document.createElement('div');
  bar.className = 'live-example-controls';
  const add = (label: string, partial: { ariaLabel?: string; title?: string }) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.addEventListener('click', () => {
      chart.update(partial);
      show();
    });
    bar.append(button);
  };
  add('Set ariaLabel', { ariaLabel: 'Sales rose from 4 to 8 over four months' });
  add('Clear ariaLabel', { ariaLabel: '' });
  add('Clear the title too', { ariaLabel: '', title: '' });
  el.closest('[data-live-example]')!.append(bar, out);
  return chart;
}
