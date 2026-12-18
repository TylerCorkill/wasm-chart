import { createChart, line, register } from '@wasmchart/canvas';

export function mount(el: HTMLElement) {
  register(line);
  const start = Date.UTC(2026, 0, 1);
  const t = Array.from({ length: 24 }, (_, i) => new Date(start + i * 6 * 3600 * 1000));
  // Dates make the x axis a time axis. Ticks and labels use local time unless `utc: true`.
  const chart = createChart(el, {
    type: 'line',
    title: 'Time axis (UTC)',
    x: { field: 't', scale: 'time', utc: true },
    y: { field: 'v' },
    series: [{ id: 'temp', data: { t, v: t.map((_, i) => 10 + 6 * Math.sin(i / 3)) } }],
  });
  const bar = document.createElement('div');
  bar.className = 'live-example-controls';
  for (const utc of [true, false]) {
    const button = document.createElement('button');
    button.textContent = utc ? 'UTC' : 'Local time';
    button.addEventListener('click', () => chart.update({ x: { utc }, title: utc ? 'Time axis (UTC)' : 'Time axis (local)' }));
    bar.append(button);
  }
  el.closest('[data-live-example]')!.append(bar);
  return chart;
}
