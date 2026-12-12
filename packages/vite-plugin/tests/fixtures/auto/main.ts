import '@wasmchart/canvas/auto';

const el = document.createElement('wasm-chart') as HTMLElement & { spec: unknown };
el.style.height = '400px';
document.getElementById('chart')?.append(el);
el.spec = { type: 'line', x: { field: 'x' }, y: { field: 'y' }, series: [{ id: 'a', data: { x: [0, 1, 2], y: [1, 3, 2] } }] };
