// WART-1 benchmark kernels in TypeScript. Same algorithms as bench/ts-vs-wasm/crate/src/lib.rs.

export const BINS = 50;

/**
 * Counts finite values into 50 equal-width bins over [min, max]; bins are half-open `[a, b)`,
 * the last one closed. A zero range puts every value in bin 0.
 */
export function binCounts(values: Float64Array): Uint32Array {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (Number.isFinite(v)) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  const counts = new Uint32Array(BINS);
  const span = max - min;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) continue;
    let b = span > 0 ? Math.trunc(((v - min) / span) * BINS) : 0;
    if (b > BINS - 1) b = BINS - 1;
    counts[b]!++;
  }
  return counts;
}

function extent(values: Float64Array): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return [lo, hi];
}

/**
 * Maps points through x: [xmin, xmax] → [0, 1000] and y: [ymin, ymax] → [500, 0], returning
 * interleaved `[x0, y0, x1, y1, …]`. A zero range maps to the range start (x 0, y 500).
 */
export function lineGeometry(x: Float64Array, y: Float64Array): Float32Array {
  const [x0, x1] = extent(x);
  const [y0, y1] = extent(y);
  const xs = x1 - x0;
  const ys = y1 - y0;
  const out = new Float32Array(2 * x.length);
  for (let i = 0; i < x.length; i++) {
    out[2 * i] = xs > 0 ? ((x[i]! - x0) / xs) * 1000 : 0;
    out[2 * i + 1] = ys > 0 ? 500 - ((y[i]! - y0) / ys) * 500 : 500;
  }
  return out;
}

/** mulberry32 PRNG: deterministic uniforms in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const N = 1_000_000;

/**
 * Benchmark data from one mulberry32(42) stream: histogram values first (sum of 4 uniforms,
 * scaled to mean 100, sd 15), then the line (x = i, y a random walk with step uniform - 0.5).
 */
export function makeData(n = N): { hist: Float64Array; x: Float64Array; y: Float64Array } {
  const rand = mulberry32(42);
  const sd4 = Math.sqrt(4 / 12);
  const hist = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const s = rand() + rand() + rand() + rand();
    hist[i] = 100 + ((s - 2) / sd4) * 15;
  }
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  let walk = 0;
  for (let i = 0; i < n; i++) {
    walk += rand() - 0.5;
    x[i] = i;
    y[i] = walk;
  }
  return { hist, x, y };
}

export const deliberateTypeError: number = 'not a number';
