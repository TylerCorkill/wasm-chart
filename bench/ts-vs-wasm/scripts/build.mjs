#!/usr/bin/env node
// Builds the bench crate into bench/ts-vs-wasm/wasm/ (bench.js + bench.wasm) with WART-4's pipeline.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWasm } from '../../../scripts/build-wasm.mjs';

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');
const r = await buildWasm({ crate: 'wasmchart-bench', features: [], outDir: join(pkg, 'wasm'), outName: 'bench' });
console.log(`bench.wasm: ${r.raw} bytes raw, ${r.gzip} gzip`);
