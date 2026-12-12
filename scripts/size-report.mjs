#!/usr/bin/env node
// Turns reports/wasm-sizes.json (written by `pnpm build:wasm`) into reports/size-report.md.
// Fails closed (C7) if the input is missing or malformed.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const input = join(root, 'reports', 'wasm-sizes.json');
const output = join(root, 'reports', 'size-report.md');

try {
  const sizes = JSON.parse(readFileSync(input, 'utf8'));
  const lines = ['## wasm sizes', '', '| package | raw bytes | gzip bytes |', '|---|---:|---:|'];
  for (const pkg of ['canvas', 'gpu']) {
    const s = sizes[pkg];
    if (!s || typeof s.raw !== 'number' || typeof s.gzip !== 'number') throw new Error(`no sizes for ${pkg}`);
    lines.push(`| ${pkg} | ${s.raw} | ${s.gzip} |`);
  }
  lines.push('', `${sizes.rustc} · wasm-bindgen ${sizes.wasmBindgen}`, '');
  writeFileSync(output, lines.join('\n'));
  console.log(lines.join('\n'));
} catch (err) {
  console.error(`size-report: ${err instanceof Error ? err.message : err} (run pnpm build:wasm first)`);
  process.exit(1);
}
