import '@wasmchart/canvas/auto';

const el = document.createElement('wasm-chart');
el.spec = { type: 'histogram', data: { values: [1, 2, 2, 3, 3, 3, 4, 4, 5] } };
document.getElementById('chart').append(el);
