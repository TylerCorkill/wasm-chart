#!/usr/bin/env node
// Prints raw and gzip (level 9) bytes for the TS kernels bundle, bench.wasm and its minified
// glue, plus the gzip sum of the wasm side. Run after scripts/build.mjs.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');
const gz = (b) => gzipSync(b, { level: 9 }).length;

async function minified(entry) {
  const out = await build({ entryPoints: [entry], bundle: true, minify: true, format: 'esm', write: false, logLevel: 'error' });
  return Buffer.from(out.outputFiles[0].contents);
}

const pieces = [
  ['TS kernels (esbuild --bundle --minify --format=esm)', await minified(join(pkg, 'src', 'kernels.ts'))],
  ['bench.wasm (wasm-opt -Os)', readFileSync(join(pkg, 'wasm', 'bench.wasm'))],
  ['bench.js glue (same minify)', await minified(join(pkg, 'wasm', 'bench.js'))],
];
const rows = pieces.map(([name, bytes]) => [name, bytes.length, gz(bytes)]);
const w = Math.max(...rows.map((r) => r[0].length));
console.log(`${'piece'.padEnd(w)}  ${'raw'.padStart(7)}  ${'gzip'.padStart(7)}`);
for (const [name, raw, gzip] of rows) console.log(`${name.padEnd(w)}  ${String(raw).padStart(7)}  ${String(gzip).padStart(7)}`);
console.log(`${'wasm side gzip sum (wasm + glue)'.padEnd(w)}  ${''.padStart(7)}  ${String(rows[1][2] + rows[2][2]).padStart(7)}`);
