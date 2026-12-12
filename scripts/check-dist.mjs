#!/usr/bin/env node
// Checks the built dist/ of @wasmchart/canvas and @wasmchart/gpu: required files exist,
// the private @wasmchart/api name never leaks into published JS or types, and index.d.ts
// exports exactly the public API. Fails closed (C7): any error while checking exits non-zero.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGES = ['canvas', 'gpu'];
const REQUIRED = ['index.js', 'index.d.ts', 'element.js', 'element.d.ts', 'auto.js', 'auto.d.ts'];
const PRIVATE_NAME = '@wasmchart/api';
// The generated spec types (WART-12).
const SPEC_TYPES = ['ChartSpec', 'LineSpec', 'HistogramSpec', 'CommonSpec', 'AxisSpec', 'SeriesSpec', 'BinsSpec', 'BinMethod', 'ScaleKind', 'CurveKind', 'Normalize', 'ThemeName'];
const PUBLIC_EXPORTS = ['init', 'isSupported', 'Backend', 'InitOptions', 'VERSION', 'createChart', 'Chart', 'ChartDef', 'defineChart', 'histogram', 'line', 'register', 'ChartSpecError', 'DataInput', 'ColumnInput', 'DeepPartial', 'defineElement', 'WasmChartElement', 'WasmChartEventMap', 'ChartItem', 'ChartLeaveEvent', 'ChartPointerEvent', 'HistogramBin', 'LineDatum', ...SPEC_TYPES];
const FORBIDDEN_IN_TYPES = ['createLoader', 'createChartFactory', PRIVATE_NAME];

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

/** Names exported from a .d.ts file, read with the TypeScript compiler API. */
function dtsExports(file) {
  const program = ts.createProgram([file], { noEmit: true, skipLibCheck: true, types: [] });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  if (!source) throw new Error(`could not read ${file}`);
  const symbol = checker.getSymbolAtLocation(source);
  if (!symbol) throw new Error(`${file} is not a module`);
  return checker.getExportsOfModule(symbol).map((s) => s.getName()).sort();
}

function checkPackage(pkg) {
  const failures = [];
  const dist = join(root, 'packages', pkg, 'dist');
  if (!existsSync(dist)) return [`${pkg}: dist/ is missing (run pnpm build)`];
  for (const f of [...REQUIRED, `${pkg}.wasm`]) {
    if (!existsSync(join(dist, f))) failures.push(`${pkg}: missing dist/${f}`);
  }
  for (const file of walk(dist)) {
    if (!file.endsWith('.js') && !file.endsWith('.d.ts')) continue;
    if (readFileSync(file, 'utf8').includes(PRIVATE_NAME)) {
      failures.push(`${pkg}: ${relative(root, file)} contains "${PRIVATE_NAME}"`);
    }
  }
  const indexDts = join(dist, 'index.d.ts');
  if (existsSync(indexDts)) {
    const text = readFileSync(indexDts, 'utf8');
    for (const word of FORBIDDEN_IN_TYPES) {
      if (text.includes(word)) failures.push(`${pkg}: dist/index.d.ts contains "${word}"`);
    }
    const got = dtsExports(indexDts);
    const want = [...PUBLIC_EXPORTS].sort();
    if (got.join(',') !== want.join(',')) {
      failures.push(`${pkg}: dist/index.d.ts exports {${got.join(', ')}}, expected exactly {${want.join(', ')}}`);
    }
  }
  return failures;
}

let failures;
try {
  failures = PACKAGES.flatMap(checkPackage);
} catch (err) {
  console.error('check-dist: error while checking:', err);
  process.exit(1);
}
if (failures.length > 0) {
  console.error('check-dist failed:\n' + failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}
console.log(`check-dist: ok (${PACKAGES.join(', ')})`);
