#!/usr/bin/env node
// Writes the size measurements the `budgets` job checks (X5) into .budgets/measurements.json,
// merging into the file when it exists (size keys win; a malformed file exits 1, C7).
//   canvas-wasm-gzip, gpu-wasm-gzip   gzip level 9 of packages/<pkg>/dist/<pkg>.wasm (as WART-4/10)
//   canvas-wasm-trimmed-line[:full-raw|:histogram-retained]   WART-43's measureTrimmedLine on
//                                      target/wasm-build/unstripped/canvas_bg.wasm (needs twiggy and
//                                      `pnpm --filter @wasmchart/trim build`)
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { DEFAULT_MEASUREMENTS, root } from './lib.mjs';

const GZIP_LEVEL = 9;
const need = (file) => {
  if (!existsSync(file)) throw new Error(`missing input ${file}`);
  return file;
};
const gzipBytes = (file) => gzipSync(readFileSync(need(file)), { level: GZIP_LEVEL }).length;

async function main() {
  const values = {
    'canvas-wasm-gzip': gzipBytes(join(root, 'packages', 'canvas', 'dist', 'canvas.wasm')),
    'gpu-wasm-gzip': gzipBytes(join(root, 'packages', 'gpu', 'dist', 'gpu.wasm')),
  };
  const unstripped = need(join(root, 'target', 'wasm-build', 'unstripped', 'canvas_bg.wasm'));
  need(join(root, 'packages', 'trim', 'dist', 'index.js'));
  const { measureTrimmedLine, measurementKeys, mergeMeasurements } = await import('../../packages/trim/scripts/measure-trim.mjs');
  let trimmed;
  try {
    trimmed = await measureTrimmedLine(unstripped);
  } catch (err) {
    if (err.code === 'ENOENT' && String(err.syscall).includes('twiggy')) throw new Error('twiggy not found on PATH (cargo install twiggy --locked)');
    throw err;
  }
  Object.assign(values, measurementKeys(trimmed));
  mergeMeasurements(values, DEFAULT_MEASUREMENTS);
  console.log(JSON.stringify(values, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`::error::measure-size: ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
  });
}
