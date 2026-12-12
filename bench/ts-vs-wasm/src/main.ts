import init, { alloc_f64, bin, free_f64, free_result, geometry } from '../wasm/bench.js';
import wasmUrl from '../wasm/bench.wasm?url';
import { BINS, binCounts, lineGeometry, makeData, N } from './kernels';

const WARMUP = 3;
const RUNS = 20;
const status = document.getElementById('status')!;

interface Stats { median: number; min: number; max: number }
type Timings = Record<string, Stats>;

function stats(xs: number[]): Stats {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length / 2;
  const median = s.length % 2 ? s[Math.floor(mid)]! : (s[mid - 1]! + s[mid]!) / 2;
  return { median, min: s[0]!, max: s[s.length - 1]! };
}

function repeat(fn: () => void): void {
  for (let i = 0; i < WARMUP; i++) fn();
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Smallest non-zero difference seen between consecutive performance.now() calls. */
function timerResolution(): number {
  let best = Infinity;
  for (let i = 0; i < 2000; i++) {
    const a = performance.now();
    let b = performance.now();
    while (b === a) b = performance.now();
    best = Math.min(best, b - a);
  }
  return best;
}

async function main(): Promise<void> {
  const out = await init({ module_or_path: wasmUrl });
  const mem = () => out.memory.buffer;
  const data = makeData(N);

  function wasmBin() {
    const t0 = performance.now();
    const p = alloc_f64(N);
    new Float64Array(mem(), p, N).set(data.hist);
    const t1 = performance.now();
    const r = bin(p, N);
    const t2 = performance.now();
    const counts = new Uint32Array(mem(), r, BINS).slice();
    const t3 = performance.now();
    free_f64(p, N);
    free_result();
    return { copy: t1 - t0, compute: t2 - t1, total: t3 - t0, counts };
  }

  function wasmGeom() {
    const t0 = performance.now();
    const px = alloc_f64(N);
    const py = alloc_f64(N);
    new Float64Array(mem(), px, N).set(data.x);
    new Float64Array(mem(), py, N).set(data.y);
    const t1 = performance.now();
    const r = geometry(px, py, N);
    const t2 = performance.now();
    const view = new Float32Array(mem(), r, 2 * N);
    const t3 = performance.now();
    const check = view.slice(); // for the correctness check only; not timed
    free_f64(px, N);
    free_f64(py, N);
    free_result();
    return { copy: t1 - t0, compute: t2 - t1, total: t3 - t0, check };
  }

  // Correctness check before any timing.
  const tsCounts = binCounts(data.hist);
  const wCounts = wasmBin().counts;
  const binsOk = tsCounts.every((c, i) => c === wCounts[i]);
  const tsGeom = lineGeometry(data.x, data.y);
  const wGeom = wasmGeom().check;
  let maxDiff = 0;
  for (let i = 0; i < tsGeom.length; i++) maxDiff = Math.max(maxDiff, Math.abs(tsGeom[i]! - wGeom[i]!));
  const geomOk = maxDiff <= 1e-3;
  if (!binsOk || !geomOk) {
    status.textContent = `MISMATCH (bins ${binsOk ? 'ok' : 'differ'}, geometry max diff ${maxDiff})`;
    return;
  }
  status.textContent = `correctness check passed (bins identical, geometry max diff ${maxDiff}). Running…`;
  await tick();

  const results: Record<string, Timings> = {};
  // Histogram: TS block, then wasm block.
  {
    repeat(() => binCounts(data.hist));
    const ts: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const t0 = performance.now();
      binCounts(data.hist);
      ts.push(performance.now() - t0);
    }
    await tick();
    repeat(() => wasmBin());
    const copy: number[] = [], compute: number[] = [], total: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const r = wasmBin();
      copy.push(r.copy); compute.push(r.compute); total.push(r.total);
    }
    results.histogram = { tsCompute: stats(ts), wasmCopy: stats(copy), wasmCompute: stats(compute), wasmTotal: stats(total) };
  }
  await tick();
  // Line geometry.
  {
    repeat(() => lineGeometry(data.x, data.y));
    const ts: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const t0 = performance.now();
      lineGeometry(data.x, data.y);
      ts.push(performance.now() - t0);
    }
    await tick();
    repeat(() => wasmGeom());
    const copy: number[] = [], compute: number[] = [], total: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const r = wasmGeom();
      copy.push(r.copy); compute.push(r.compute); total.push(r.total);
    }
    results.lineGeometry = { tsCompute: stats(ts), wasmCopy: stats(copy), wasmCompute: stats(compute), wasmTotal: stats(total) };
  }

  const report = {
    userAgent: navigator.userAgent,
    seed: 42,
    n: N,
    warmup: WARMUP,
    runs: RUNS,
    timerResolutionMs: timerResolution(),
    correctness: { binsIdentical: binsOk, geometryMaxDiff: maxDiff },
    results,
  };
  const rows = Object.entries(results).flatMap(([kernel, t]) =>
    Object.entries(t).map(([m, s]) => `<tr><td>${kernel}</td><td>${m}</td><td>${s.median.toFixed(2)}</td><td>${s.min.toFixed(2)}</td><td>${s.max.toFixed(2)}</td></tr>`),
  );
  document.getElementById('table')!.innerHTML =
    `<table><tr><th>kernel</th><th>measure</th><th>median ms</th><th>min ms</th><th>max ms</th></tr>${rows.join('')}</table>`;
  (document.getElementById('json') as HTMLTextAreaElement).value = JSON.stringify(report, null, 2);
  status.textContent = 'done';
}

document.getElementById('run')!.addEventListener('click', () => {
  (document.getElementById('run') as HTMLButtonElement).disabled = true;
  main().catch((e: unknown) => {
    status.textContent = `error: ${e instanceof Error ? e.message : String(e)}`;
  });
});
