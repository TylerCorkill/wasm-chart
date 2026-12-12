#!/usr/bin/env node
// Checks that importing the packed @wasmchart/canvas and @wasmchart/gpu on a server is safe (D10):
// builds, packs both packages, installs the tarballs into a fresh temp dir, and imports them
// with window/document/self throwing and fetch/navigator wrapped to throw on use.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(cmd, args, cwd) {
  console.log(`$ ${[cmd, ...args].join(' ')}`);
  const res = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${res.status})`);
}

const PRELOAD = `
const forbid = (name) => () => { throw new Error('server import touched ' + name); };
for (const name of ['window', 'document', 'self']) {
  Object.defineProperty(globalThis, name, { get: forbid(name), configurable: true });
}
globalThis.fetch = forbid('fetch');
Object.defineProperty(globalThis, 'navigator', {
  get: () => new Proxy({}, { get: (_t, key) => { throw new Error('server import touched navigator.' + String(key)); } }),
  configurable: true,
});
`;

const work = mkdtempSync(join(tmpdir(), 'wasmchart-ssr-'));
try {
  run('pnpm', ['build'], root);
  const packs = join(work, 'packs');
  for (const pkg of ['canvas', 'gpu']) {
    run('pnpm', ['--filter', `@wasmchart/${pkg}`, 'pack', '--pack-destination', packs], root);
  }
  const tarballs = readdirSync(packs).filter((f) => f.endsWith('.tgz')).map((f) => join(packs, f));
  const app = join(work, 'app');
  run('mkdir', ['-p', app], work);
  run('npm', ['init', '-y', '--silent'], app);
  run('npm', ['i', '--no-audit', '--no-fund', ...tarballs], app);
  writeFileSync(join(app, 'preload.mjs'), PRELOAD);
  run(
    'node',
    ['--import', './preload.mjs', '--input-type=module', '-e', "await import('@wasmchart/canvas'); await import('@wasmchart/gpu'); console.log('ssr import: ok');"],
    app,
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
