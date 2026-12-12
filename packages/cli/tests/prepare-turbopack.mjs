#!/usr/bin/env node
// Builds the Turbopack fixture and trims it, once (WART-47).
//
// Copies packages/cli/tests/fixtures/next-turbopack-line-only (without .next and node_modules) to the
// git-ignored packages/cli/tests/.tmp/next-turbopack-line-only, symlinks that copy's node_modules to the
// fixture's own (installed as a workspace member), runs `next build --turbopack` there, then the built
// CLI (`wasmchart trim .next`). The Vitest suite (a beforeAll in turbopack.test.ts) and the Playwright webServer both call this script;
// whichever starts first builds, the other reuses the result. The script is idempotent: it does nothing
// when .tmp/.../.next/.wasmchart-prepared exists (written last). The wasm names before and after the trim are in
// .tmp/.../prepared.json; .tmp/.../.next-before is the build before the trim.
//
// There is no staleness check. After changing the CLI or the fixture, delete packages/cli/tests/.tmp
// to force a rebuild. Needs `pnpm build` first (packages/canvas/dist and packages/cli/dist).
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(here, 'fixtures', 'next-turbopack-line-only');
const preparedDir = join(here, '.tmp', 'next-turbopack-line-only');
const markerFile = join(preparedDir, '.next', '.wasmchart-prepared');
const cli = join(here, '..', 'dist', 'cli.js');

const scratch = mkdtempSync(join(tmpdir(), 'wasmchart-cli-scratch-'));

function run(label, command, args) {
  const res = spawnSync(command, args, {
    cwd: preparedDir,
    stdio: 'inherit',
    // A private TMPDIR keeps the CLI's `wasmchart-trim-*` temp dirs out of the shared one (see tests/helpers.ts).
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', TMPDIR: scratch },
  });
  if (res.status !== 0) {
    console.error(`prepare-turbopack: ${label} failed (exit ${res.status})`);
    process.exit(1);
  }
}

/** Every file under `dir/static` named `*.wasm`, relative to `dir`. */
function wasmFiles(dir) {
  const out = [];
  const visit = (abs, rel) => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) visit(join(abs, e.name), r);
      else if (e.name.endsWith('.wasm')) out.push(r);
    }
  };
  visit(dir, '');
  return out.sort();
}

function main() {
  if (existsSync(markerFile)) return;
  if (!existsSync(cli)) throw new Error('prepare-turbopack: run pnpm build first (packages/cli/dist/cli.js is missing)');
  if (!existsSync(join(fixtureDir, 'node_modules'))) throw new Error('prepare-turbopack: run pnpm install first');

  rmSync(preparedDir, { recursive: true, force: true });
  mkdirSync(dirname(preparedDir), { recursive: true });
  cpSync(fixtureDir, preparedDir, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (src) => !['.next', 'node_modules', 'next-env.d.ts'].includes(basename(src)),
  });
  symlinkSync(join(fixtureDir, 'node_modules'), join(preparedDir, 'node_modules'), 'dir');

  const next = createRequire(join(fixtureDir, 'package.json')).resolve('next/dist/bin/next');
  run('next build --turbopack', process.execPath, [next, 'build', '--turbopack']);
  const before = wasmFiles(join(preparedDir, '.next'));
  // A pristine copy for the tests that need an untrimmed build (they copy it to their own temp directory).
  cpSync(join(preparedDir, '.next'), join(preparedDir, '.next-before'), {
    recursive: true,
    verbatimSymlinks: true,
    filter: (src) => basename(src) !== 'cache',
  });
  run('wasmchart trim .next', process.execPath, [cli, 'trim', '.next']);
  const after = wasmFiles(join(preparedDir, '.next'));

  // The manifest lives outside .next: the old wasm name in it would fail the "no file mentions the old name" scan.
  writeFileSync(join(preparedDir, 'prepared.json'), `${JSON.stringify({ before, after }, null, 2)}\n`);
  // Written last: its presence means the build and the trim both finished.
  writeFileSync(markerFile, 'prepared\n');
}

main();
