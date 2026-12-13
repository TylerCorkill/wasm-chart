#!/usr/bin/env node
// Builds the workspace and packs every non-private package under `packages/` into `.smoke/packs/`
// (WART-48). Packages added later are picked up automatically. Run directly it always rebuilds
// (`pnpm build`: the wasm, then every package); with `SMOKE_SKIP_BUILD=1` it packs what is already
// built (CI downloads the build job's `dist` folders instead of rebuilding the wasm in every leg).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const packsDir = join(repoRoot, '.smoke', 'packs');

function run(cmd, args) {
  const res = spawnSync(cmd, args, { cwd: repoRoot, stdio: 'inherit' });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${res.status})`);
}

/** The names of the non-private packages under `packages/`. */
export function publicPackages() {
  const names = [];
  for (const dir of readdirSync(join(repoRoot, 'packages'), { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    let json;
    try {
      json = JSON.parse(readFileSync(join(repoRoot, 'packages', dir.name, 'package.json'), 'utf8'));
    } catch {
      continue;
    }
    if (json.private !== true && typeof json.name === 'string') names.push(json.name);
  }
  return names.sort();
}

export function pack() {
  if (process.env.SMOKE_SKIP_BUILD !== '1') run('pnpm', ['build']);
  rmSync(packsDir, { recursive: true, force: true });
  mkdirSync(packsDir, { recursive: true });
  for (const name of publicPackages()) run('pnpm', ['--filter', name, 'pack', '--pack-destination', packsDir]);
  return packsDir;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`smoke pack: ${pack()}`);
}
