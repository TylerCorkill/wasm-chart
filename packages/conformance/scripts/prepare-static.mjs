#!/usr/bin/env node
// Makes `.static/` for the auto-entry check (WART-42): `pnpm pack` of both packages, extracted to
// `.static/npm/@wasmchart/<pkg>/`, plus the committed pages from `packages/conformance/static/`.
// Assumes `pnpm build` has run. Served by `static-server.mjs --root .static`.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PACKAGES = ['canvas', 'gpu'];
const PAGES = ['index.html', 'index-gpu.html'];
const out = join(root, '.static');

for (const pkg of PACKAGES) {
  if (!existsSync(join(root, 'packages', pkg, 'dist', 'auto.js'))) {
    console.error('run pnpm build first');
    process.exit(1);
  }
}

function run(cmd, args) {
  const res = spawnSync(cmd, args, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${res.status})`);
}

rmSync(out, { recursive: true, force: true });
const work = mkdtempSync(join(tmpdir(), 'wasmchart-static-'));
try {
  for (const pkg of PACKAGES) {
    const packs = join(work, `${pkg}-pack`);
    mkdirSync(packs);
    run('pnpm', ['--filter', `@wasmchart/${pkg}`, 'pack', '--pack-destination', packs]);
    const tarball = readdirSync(packs).find((f) => f.endsWith('.tgz'));
    if (tarball === undefined) throw new Error(`pnpm pack made no tarball for ${pkg}`);
    const extracted = join(work, `${pkg}-extracted`);
    mkdirSync(extracted);
    run('tar', ['-xzf', join(packs, tarball), '-C', extracted]);
    const dest = join(out, 'npm', '@wasmchart', pkg);
    mkdirSync(dirname(dest), { recursive: true });
    renameSync(join(extracted, 'package'), dest);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
for (const page of PAGES) copyFileSync(join(root, 'packages', 'conformance', 'static', page), join(out, page));
console.log(`prepare-static: ${out}`);
