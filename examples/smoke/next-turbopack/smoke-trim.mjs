// Runs after `next build --turbopack` (WART-50): unless SMOKE_TRIM=off, records the names of the wasm
// files in .next (the spec checks none of them survives), then trims with `wasmchart trim .next`.
import { spawnSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

if (process.env.SMOKE_TRIM === 'off') {
  console.log('smoke-trim: SMOKE_TRIM=off, not trimming');
  process.exit(0);
}

/** Every .wasm file under `dir`, except under .next/cache (not in the CLI's scope). */
function wasmFiles(dir, rel = '') {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const r = rel === '' ? e.name : `${rel}/${e.name}`;
    if (r === 'cache') continue;
    if (e.isDirectory()) out.push(...wasmFiles(join(dir, e.name), r));
    else if (e.isFile() && e.name.endsWith('.wasm')) out.push(e.name);
  }
  return out;
}

const names = [...new Set(wasmFiles('.next'))].sort();
if (names.length === 0) throw new Error('smoke-trim: no wasm file under .next');
writeFileSync('.next-smoke-pretrim.json', JSON.stringify(names) + '\n');
console.log(`smoke-trim: wasm before the trim: ${names.map((n) => basename(n)).join(', ')}`);

const res = spawnSync('pnpm', ['exec', 'wasmchart', 'trim', '.next', '--strict'], { stdio: 'inherit' });
process.exit(res.status ?? 1);
