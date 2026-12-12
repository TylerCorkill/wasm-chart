#!/usr/bin/env node
// Checks the built dist/ of @wasmchart/canvas and @wasmchart/gpu: required files exist,
// and the private @wasmchart/api name never leaks into published JS or types.
// Fails closed (C7): any error while checking exits non-zero.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGES = ['canvas', 'gpu'];
const REQUIRED = ['index.js', 'index.d.ts', 'element.js', 'element.d.ts', 'auto.js', 'auto.d.ts'];
const PRIVATE_NAME = '@wasmchart/api';

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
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
