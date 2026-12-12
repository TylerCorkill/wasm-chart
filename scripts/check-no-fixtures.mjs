#!/usr/bin/env node
// Fails if a release wasm exports any `fixture_*` name (X15). Takes wasm paths as arguments
// (default: the built canvas.wasm and gpu.wasm). Fails closed: a missing or unreadable file is an error.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import wabtInit from 'wabt';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULTS = [join(root, 'packages/canvas/dist/canvas.wasm'), join(root, 'packages/gpu/dist/gpu.wasm')];

/** Export names of a wasm binary, read with wabt (its text form lists `(export "name" ...)`). */
function exportNames(wabt, file) {
  // A plain Uint8Array copy: wabt ignores the byteOffset of a Node Buffer view.
  const mod = wabt.readWasm(new Uint8Array(readFileSync(file)), {
    mutable_globals: true,
    sat_float_to_int: true,
    sign_extension: true,
    bulk_memory: true,
    reference_types: true,
    multi_value: true,
  });
  try {
    const text = mod.toText({ foldExprs: false, inlineExport: false });
    return [...text.matchAll(/^\s*\(export "((?:[^"\\]|\\.)*)"/gm)].map((m) => m[1]);
  } finally {
    mod.destroy();
  }
}

async function main() {
  const files = process.argv.length > 2 ? process.argv.slice(2) : DEFAULTS;
  const wabt = await wabtInit();
  const failures = [];
  for (const file of files) {
    if (!existsSync(file)) {
      failures.push(`${file}: file not found`);
      continue;
    }
    const bad = exportNames(wabt, file).filter((n) => n.startsWith('fixture_'));
    if (bad.length > 0) failures.push(`${file}: exports ${bad.join(', ')}`);
  }
  if (failures.length > 0) {
    console.error('check-no-fixtures failed:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
  console.log(`check-no-fixtures: ok (${files.length} file${files.length === 1 ? '' : 's'})`);
}

main().catch((err) => {
  console.error('check-no-fixtures: error while checking:', err);
  process.exit(1);
});
