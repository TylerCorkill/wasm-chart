// Generates crates/wasmchart-core/tests/fixtures/scale/{linear,log,band}.json from d3.
//
// Regenerate (not run in CI; the fixtures are committed):
//
//   node scripts/gen-scale-fixtures.mjs
//
// Needs the pinned devDependencies d3-array, d3-scale and d3-format
// (`pnpm install`). Each case is
//   { domain: [a, b], range: [r0, r1], count, values, labels, nice }
// `values` are d3's ticks sorted ascending (labels follow their values); `nice`
// keeps the domain's orientation. Labels are d3.format(".{p}~f") with `p` from
// d3.precisionFixed(step), commas from |value| >= 10,000, U+2212 minus and "-0"
// normalised to "0". Log labels follow d3's tickFormat rule (`i <= k`) with the
// same number format, computed here rather than with d3's default `.0e` format.
// The degenerate-domain and exponent-notation cases are literal (author rules,
// not d3 output): see HAND_LINEAR.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scaleBand, scaleLinear, scaleLog } from "d3-scale";
import { precisionFixed } from "d3-format";
import { format } from "d3-format";
import { tickStep } from "d3-array";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "crates/wasmchart-core/tests/fixtures/scale");

const MINUS = "−";

function label(value, step) {
  const p = precisionFixed(step);
  let s = format(`.${p}~f`)(value).replace("−", "-");
  if (Math.abs(value) >= 1e21 || (step > 0 && step < 1e-6)) {
    throw new Error(`exponent notation needed for ${value} step ${step}: hand-write it`);
  }
  if (/^-0(\.0+)?$/.test(s)) s = "0";
  const neg = s.startsWith("-");
  if (neg) s = s.slice(1);
  if (Math.abs(value) >= 10000) {
    const [int, frac] = s.split(".");
    s = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (frac ? "." + frac : "");
  }
  return neg ? MINUS + s : s;
}

const ascending = (a) => [...a].sort((x, y) => x - y);

function linearCase(domain, range, count) {
  const s = scaleLinear().domain(domain);
  const values = ascending(s.ticks(count));
  const [lo, hi] = ascending(domain);
  const step = tickStep(lo, hi, count);
  return {
    domain,
    range,
    count,
    values,
    labels: values.map((v) => label(v, step)),
    nice: s.nice(count).domain(),
  };
}

// d3's log tick loop, only to learn whether it fell back to linear ticks.
function logFellBack(u, v, n) {
  let i = Math.log10(u);
  let j = Math.log10(v);
  if (!(j - i < n)) return false;
  i = Math.floor(i);
  j = Math.ceil(j);
  let len = 0;
  for (; i <= j; ++i) {
    for (let k = 1; k < 10; ++k) {
      const t = i < 0 ? k / Math.pow(10, -i) : k * Math.pow(10, i);
      if (t < u) continue;
      if (t > v) break;
      ++len;
    }
  }
  return len * 2 < n;
}

function logCase(domain, range, count) {
  const s = scaleLog().domain(domain);
  const [u, v] = ascending(domain);
  const values = ascending(s.ticks(count));
  let labels;
  if (logFellBack(u, v, count)) {
    const step = tickStep(u, v, count);
    labels = values.map((x) => label(x, step));
  } else {
    const k = Math.max(1, (10 * count) / values.length);
    const shown = values.filter((d) => {
      let i = d / Math.pow(10, Math.round(Math.log10(d)));
      if (i * 10 < 10 - 0.5) i *= 10;
      return i <= k;
    });
    const step = Math.min(...shown);
    labels = values.map((d) => (shown.includes(d) ? label(d, step) : ""));
    if (shown.length === 0) labels = values.map(() => "");
  }
  return { domain, range, count, values, labels, nice: s.nice().domain() };
}

const W = [0, 500];
const H = [400, 0];

const linearDomains = [
  [0, 1],
  [0, 100],
  [-1, 1],
  [0.001, 0.002],
  [1e6, 1e7],
  [-37.2, 912.4],
  [0, 1e15],
  [0, 10],
  [-5, 5],
  [0, 25000],
  [0, 1234567],
  [123456, 123789],
  [0.5, 0.75],
];
const reversedLinear = [[10, 0], [1, -1]];
const counts = [2, 5, 10];

const linear = [];
for (const d of linearDomains) for (const c of counts) linear.push(linearCase(d, W, c));
for (const d of reversedLinear) {
  for (const c of counts) {
    linear.push(linearCase(d, W, c));
    linear.push(linearCase(d, H, c));
  }
}

// Literal cases: degenerate domains (author rules) and exponent notation.
const HAND_LINEAR = [
  ...[2, 5, 10].map((count) => ({
    domain: [0, 0], range: W, count, values: [0], labels: ["0"], nice: [-1, 1],
  })),
  { domain: [5, 5], range: W, count: 2, values: [5], labels: ["5"], nice: [4.5, 5.5] },
  { domain: [5, 5], range: W, count: 5, values: [5], labels: ["5"], nice: [4.4, 5.6] },
  { domain: [5, 5], range: W, count: 10, values: [5], labels: ["5"], nice: [4.5, 5.5] },
  {
    domain: [1e-12, 2e-12], range: W, count: 2,
    values: [1e-12, 1.5e-12, 2e-12],
    labels: ["1e" + MINUS + "12", "1.5e" + MINUS + "12", "2e" + MINUS + "12"],
    nice: [1e-12, 2e-12],
  },
  {
    domain: [1e-12, 2e-12], range: W, count: 5,
    values: [1e-12, 1.2e-12, 1.4e-12, 1.6e-12, 1.8e-12, 2e-12],
    labels: ["1", "1.2", "1.4", "1.6", "1.8", "2"].map((m) => m + "e" + MINUS + "12"),
    nice: [1e-12, 2e-12],
  },
  {
    domain: [1e-12, 2e-12], range: W, count: 10,
    values: [1e-12, 1.1e-12, 1.2e-12, 1.3e-12, 1.4e-12, 1.5e-12, 1.6e-12, 1.7e-12, 1.8e-12, 1.9e-12, 2e-12],
    labels: ["1", "1.1", "1.2", "1.3", "1.4", "1.5", "1.6", "1.7", "1.8", "1.9", "2"].map(
      (m) => m + "e" + MINUS + "12",
    ),
    nice: [1e-12, 2e-12],
  },
];
linear.push(...HAND_LINEAR);

const logDomains = [
  [1, 10],
  [1, 1e6],
  [0.01, 100],
  [3, 70],
  [1, 1.5],
  [1e-5, 1],
  [2, 2000],
  [1, 1e12],
];
const log = [];
for (const d of logDomains) for (const c of [5, 10]) log.push(logCase(d, W, c));
for (const c of [5, 10]) {
  log.push(logCase([100, 1], W, c));
  log.push(logCase([100, 1], H, c));
}

// Band cases: one parameter varied at a time, plus combinations. `ticks` is
// scale(key) + bandwidth / 2 per unique key (d3 has no band ticks).
function bandCase(domain, range, opts = {}) {
  const s = scaleBand().domain(domain).range(range);
  if (opts.paddingInner !== undefined) s.paddingInner(opts.paddingInner);
  if (opts.paddingOuter !== undefined) s.paddingOuter(opts.paddingOuter);
  if (opts.align !== undefined) s.align(opts.align);
  if (opts.round !== undefined) s.round(opts.round);
  const keys = s.domain();
  return {
    domain,
    range,
    paddingInner: opts.paddingInner ?? 0,
    paddingOuter: opts.paddingOuter ?? 0,
    align: opts.align ?? 0.5,
    round: opts.round ?? false,
    bandwidth: s.bandwidth(),
    step: s.step(),
    positions: keys.map((k) => s(k)),
    ticks: keys.map((k) => ({ value: s(k) + s.bandwidth() / 2, label: k })),
  };
}
const keysN = (n) => Array.from({ length: n }, (_, i) => `k${i}`);
const band = [
  ...[1, 3, 10].map((n) => bandCase(keysN(n), W)),
  ...[0.1, 0.5, 1].map((p) => bandCase(keysN(3), W, { paddingInner: p })),
  ...[0.5, 2].map((p) => bandCase(keysN(3), W, { paddingOuter: p })),
  ...[0, 1].map((a) => bandCase(keysN(3), W, { paddingOuter: 0.5, align: a })),
  bandCase(keysN(5), [0, 503.7], { round: true }),
  bandCase(keysN(5), [0, 503.7], { round: false }),
  bandCase(keysN(7), [0, 503.7], { round: true, paddingInner: 0.2, paddingOuter: 0.5 }),
  bandCase(keysN(7), [0, 503.7], { round: true, paddingInner: 0.3, align: 0.2 }),
  bandCase(keysN(4), [500, 0]),
  bandCase(keysN(4), [500, 0], { paddingInner: 0.2, paddingOuter: 1, align: 0 }),
  bandCase(keysN(4), [503.7, 0], { round: true, paddingInner: 0.1 }),
  bandCase([], W),
  bandCase(["a", "b", "a", "c", "b"], W, { paddingInner: 0.25 }),
  bandCase(keysN(6), W, { paddingInner: 0.2, paddingOuter: 0.3, align: 0.8 }),
];

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "band.json"), JSON.stringify(band, null, 1) + "\n");
writeFileSync(join(outDir, "linear.json"), JSON.stringify(linear, null, 1) + "\n");
writeFileSync(join(outDir, "log.json"), JSON.stringify(log, null, 1) + "\n");
console.log(`linear: ${linear.length} cases, log: ${log.length} cases -> ${outDir}`);
