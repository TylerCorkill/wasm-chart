#!/usr/bin/env node
// Chart trimming contract (WART-28): nothing in the wasm may refer to a chart's code except that
// chart's own `<type>_build` export. Two checks, failing closed (any thrown error, missing file
// or unreadable source exits non-zero):
//   1. no file under crates/wasmchart-wasm/src/ names the generic spec union (the whole word
//      `ChartSpec`; `ChartSpecError` does not match), because a central `match` over chart types
//      would keep every chart in the file. Lines whose trimmed text starts with `//` (so `///` and
//      `//!` too) are skipped; block comments and string literals are not special-cased, so keep
//      the word out of them.
//   2. the release canvas.wasm and gpu.wasm do not export the test-only `dummy_build`.
// Takes optional wasm paths as arguments (default: packages/<pkg>/wasm/<pkg>.wasm, as built by
// `pnpm build:wasm`) and `--src <dir>` to scan another source directory (used by the self-test).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FORBIDDEN_EXPORT = 'dummy_build';
const FORBIDDEN_WORD = /\bChartSpec\b/;

/** Every `.rs` file under `dir`. */
function rustFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...rustFiles(path));
    else if (name.endsWith('.rs')) out.push(path);
  }
  return out;
}

/** `file:line: text` for each non-comment line naming `ChartSpec`. */
export function sourceViolations(srcDir) {
  if (!existsSync(srcDir)) throw new Error(`${srcDir}: directory not found`);
  const found = [];
  for (const file of rustFiles(srcDir)) {
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (line.trim().startsWith('//')) return;
        if (FORBIDDEN_WORD.test(line)) found.push(`${file}:${i + 1}: ${line.trim()}`);
      });
  }
  return found;
}

/** The export names of a wasm file, read from its compiled module. */
export function exportNames(file) {
  if (!existsSync(file)) throw new Error(`${file}: file not found`);
  const module = new WebAssembly.Module(readFileSync(file));
  return WebAssembly.Module.exports(module).map((e) => e.name);
}

function main() {
  const args = process.argv.slice(2);
  let srcDir = join(root, 'crates/wasmchart-wasm/src');
  const srcFlag = args.indexOf('--src');
  if (srcFlag !== -1) srcDir = args.splice(srcFlag, 2)[1];
  const wasmFiles = args.length > 0 ? args : [join(root, 'packages/canvas/wasm/canvas.wasm'), join(root, 'packages/gpu/wasm/gpu.wasm')];

  const failures = [];
  for (const v of sourceViolations(srcDir)) failures.push(`${v} (a chart-type dispatch keeps every chart in the wasm)`);
  for (const file of wasmFiles) {
    if (exportNames(file).includes(FORBIDDEN_EXPORT)) failures.push(`${file}: exports ${FORBIDDEN_EXPORT}`);
  }
  if (failures.length > 0) {
    console.error('check-chart-exports failed:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
  console.log(`check-chart-exports: ok (${wasmFiles.length} wasm file${wasmFiles.length === 1 ? '' : 's'})`);
}

// Run as a script, not when the self-test imports it.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (err) {
    console.error('check-chart-exports: error while checking:', err);
    process.exit(1);
  }
}
