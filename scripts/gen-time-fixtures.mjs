// Generates crates/wasmchart-core/tests/fixtures/scale/time-{utc,new-york}.json from d3.
//
// Regenerate (not run in CI; the fixtures are committed). Run it twice, once per zone:
//
//   TZ=UTC pnpm exec node scripts/gen-time-fixtures.mjs               # -> time-utc.json
//   TZ=America/New_York pnpm exec node scripts/gen-time-fixtures.mjs  # -> time-new-york.json
//
// Needs the pinned devDependency d3-scale (`pnpm install`; it brings d3-time and
// d3-time-format). The TZ environment variable must be exactly one of the two values:
// the UTC run uses d3.scaleUtc, the New York run d3.scaleTime. Generated with Node
// v26.13.1 (current LTS when written) and the tzdata bundled with that Node build.
//
// Each case is
//   { name, zone: "UTC" | "America/New_York", count, domainMs: [a, b],
//     ticks: [{ value, label }], nice: [a', b'] }
// `ticks` are d3's `scale.ticks(count)` (epoch ms) with d3's multi-scale labels
// (`scale.tickFormat()`), `nice` is `scale.nice(count).domain()` in epoch ms. Domains are
// [start, start + duration] with start 2026-01-01T12:34:56.789Z, except the two US
// daylight-saving days, which are 24 h domains from New York local midnight of
// 2026-03-08 and 2026-11-01.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scaleTime, scaleUtc } from "d3-scale";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "crates/wasmchart-core/tests/fixtures/scale");

const tz = process.env.TZ;
const FILES = { UTC: "time-utc.json", "America/New_York": "time-new-york.json" };
if (!FILES[tz]) throw new Error(`TZ must be UTC or America/New_York, got ${tz}`);
const make = tz === "UTC" ? scaleUtc : scaleTime;

const S = 1000;
const MIN = 60 * S;
const H = 60 * MIN;
const D = 24 * H;
const start = Date.UTC(2026, 0, 1, 12, 34, 56, 789);

const DURATIONS = [
  ["50 ms", 50],
  ["900 ms", 900],
  ["2 s", 2 * S],
  ["90 s", 90 * S],
  ["20 min", 20 * MIN],
  ["1 h", H],
  ["12 h", 12 * H],
  ["3 d", 3 * D],
  ["3 weeks", 21 * D],
  ["4 months", 120 * D],
  ["2 years", 730 * D],
  ["15 years", 15 * 365 * D],
  ["60 years", 60 * 365 * D],
];
// New York local midnight: 2026-03-08 is EST (UTC-5), 2026-11-01 is still EDT (UTC-4).
const DOMAINS = [
  ...DURATIONS.map(([name, d]) => [name, [start, start + d]]),
  ["DST spring forward 2026-03-08", [Date.UTC(2026, 2, 8, 5), Date.UTC(2026, 2, 8, 5) + D]],
  ["DST fall back 2026-11-01", [Date.UTC(2026, 10, 1, 4), Date.UTC(2026, 10, 1, 4) + D]],
];

const cases = [];
for (const [name, domainMs] of DOMAINS) {
  for (const count of [5, 10]) {
    const s = make().domain(domainMs.map((t) => new Date(t)));
    const format = s.tickFormat();
    const ticks = s.ticks(count).map((d) => ({ value: +d, label: format(d) }));
    const nice = s
      .nice(count)
      .domain()
      .map((d) => +d);
    cases.push({ name, zone: tz, count, domainMs, ticks, nice });
  }
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, FILES[tz]), JSON.stringify(cases, null, 1) + "\n");
console.log(`${FILES[tz]}: ${cases.length} cases`);
