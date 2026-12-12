#!/usr/bin/env node
// The size-measurement method shared with WART-52 (README: "Size measurement"). All three numbers
// come from the same unstripped (pre-wasm-opt) canvas build, `target/wasm-build/unstripped/canvas_bg.wasm`:
//   fullRaw           byte length of that file
//   trimmedLine       byte length of trimWasm({ keepCharts: ['line'], optimize: false })
//   histogramRetained twiggy's retained_size of the item named exactly `export "histogram_build"`
// Pass rule: trimmedLine <= fullRaw - 0.9 * histogramRetained.
//
// Run directly it builds the unstripped file (needs `pnpm build:wasm` first) and merges the keys
//   canvas-wasm-trimmed-line, canvas-wasm-trimmed-line:full-raw, canvas-wasm-trimmed-line:histogram-retained
// into .budgets/measurements.json. Needs `pnpm --filter @wasmchart/trim build` and twiggy.
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { trimWasm } from '../dist/index.js';
import { buildUnstripped } from './build-unstripped.mjs';

const execFileAsync = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const MEASUREMENTS = join(root, '.budgets', 'measurements.json');
const ITEM = 'export "histogram_build"';

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

/** Finds `name` in twiggy's item tree; collects every name on the way for the error message. */
function findItem(items, name, names) {
  for (const item of items) {
    names.push(item.name);
    if (item.name === name) return item;
    const hit = item.children ? findItem(item.children, name, names) : undefined;
    if (hit) return hit;
  }
  return undefined;
}

/** `twiggy dominators` retained size of `export "histogram_build"` in `file`. No fallback. */
export async function histogramRetainedSize(file) {
  const { stdout } = await execFileAsync('twiggy', ['dominators', file, '-f', 'json'], { maxBuffer: 512 * 1024 * 1024 });
  const names = [];
  const item = findItem(JSON.parse(stdout).items, ITEM, names);
  if (!item) {
    const closest = [...new Set(names)]
      .map((n) => ({ n, d: editDistance(n.slice(0, 200), ITEM) }))
      .sort((x, y) => x.d - y.d)
      .slice(0, 5)
      .map((x) => x.n);
    throw new Error(`twiggy found no item named ${ITEM} in ${file}; the closest names are:\n${closest.join('\n')}`);
  }
  return item.retained_size;
}

/** @returns {Promise<{ fullRaw: number, trimmedLine: number, histogramRetained: number }>} */
export async function measureTrimmedLine(file) {
  const bytes = new Uint8Array(readFileSync(file));
  const trimmed = await trimWasm({ wasm: bytes, keepCharts: ['line'], optimize: false });
  return {
    fullRaw: bytes.length,
    trimmedLine: trimmed.wasm.length,
    histogramRetained: await histogramRetainedSize(file),
  };
}

/** Merges `values` into the flat `{ key: number }` file; a file that is not that fails closed (C7). */
export function mergeMeasurements(values, file = MEASUREMENTS) {
  let existing = {};
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (text !== undefined) {
    existing = JSON.parse(text);
    const flat = existing && typeof existing === 'object' && !Array.isArray(existing);
    if (!flat || !Object.values(existing).every((v) => typeof v === 'number')) {
      throw new Error(`${file} is not a flat object of numbers`);
    }
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...existing, ...values }, null, 2) + '\n');
}

/** The three `.budgets/measurements.json` keys of a measurement (X5). */
export function measurementKeys({ fullRaw, trimmedLine, histogramRetained }) {
  return {
    'canvas-wasm-trimmed-line': trimmedLine,
    'canvas-wasm-trimmed-line:full-raw': fullRaw,
    'canvas-wasm-trimmed-line:histogram-retained': histogramRetained,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const m = await measureTrimmedLine(buildUnstripped());
    mergeMeasurements(measurementKeys(m));
    console.log(JSON.stringify(m));
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
