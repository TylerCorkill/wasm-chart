// Shared deterministic generator (X11): mulberry32, seed 42, Box-Muller normals.
// Identical output to crates/wasmchart-core/tests/common/gen.rs.

export class Gen {
  private state: number;

  constructor(seed = 42) {
    this.state = seed | 0;
  }

  nextU32(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    const a = this.state;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** Uniform in [0, 1). */
  uniform(): number {
    return this.nextU32() / 4294967296;
  }

  /** Standard normal by Box-Muller (cos output only). */
  normal(): number {
    const u1 = Math.max(this.uniform(), 1e-300);
    const u2 = this.uniform();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.uniform();
  }
}

/**
 * Random walk of `n` values: starts at 0 and adds one `normal()` per value, so the first value
 * is the first normal. Same as `Gen::walk` in gen.rs (WART-30).
 */
export function walk(gen: Gen, n: number): Float64Array {
  const out = new Float64Array(n);
  let y = 0;
  for (let i = 0; i < n; i++) {
    y += gen.normal();
    out[i] = y;
  }
  return out;
}
