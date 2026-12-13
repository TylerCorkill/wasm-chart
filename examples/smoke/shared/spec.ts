// The chart specs every smoke app draws (WART-48; WART-49 uses this file as it is). Plain data: no
// package specifier and no type annotations. `scripts/smoke/run.mjs` copies it to `src/spec.ts`.
export const lineSpec = {
  type: 'line',
  title: 'Smoke',
  x: { field: 'x' },
  y: { field: 'y' },
  series: [{ id: 'a', data: { x: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], y: [3, 1, 4, 1, 5, 9, 2, 6, 5, 3] } }],
};

export const histogramSpec = {
  type: 'histogram',
  title: 'Smoke',
  data: { values: Float64Array.from({ length: 50 }, (_, i) => ((i * 37) % 50) / 5) },
};
