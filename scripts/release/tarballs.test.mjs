// Packs the six public packages after `changeset version` (in a throwaway copy) and checks each tarball.
// Excluded from the root Vitest run; `pnpm vitest run --config vitest.release.config.ts` runs it (WART-54).
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PACKAGES, RELEASE_VERSION, changesetVersion, makeThrowawayCopy, missingDists, pendingChangesets, removeCopy, repoRoot, run } from './lib.mjs';

const WASM = { canvas: 'dist/canvas.wasm', gpu: 'dist/gpu.wasm' };
let copy;
let work;
const extracted = {};

beforeAll(async () => {
  if (missingDists().length) await run('pnpm', ['build'], { cwd: repoRoot });
  copy = await makeThrowawayCopy();
  // On the Version Packages PR the changesets are already applied, and `changeset version` exits 1 with none.
  if ((await pendingChangesets(copy)).length) await changesetVersion(copy);
  work = await mkdtemp(join(tmpdir(), 'wasmchart-tarballs-'));
  for (const p of PACKAGES) {
    const out = join(work, 'tgz', p.dir);
    mkdirSync(out, { recursive: true });
    await run('pnpm', ['pack', '--pack-destination', out], { cwd: join(copy, 'packages', p.dir) });
    const tgz = (await run('ls', [out])).stdout.trim().split('\n').find((f) => f.endsWith('.tgz'));
    const dest = join(work, 'x', p.dir);
    mkdirSync(dest, { recursive: true });
    await run('tar', ['-xzf', join(out, tgz), '-C', dest]);
    const listing = (await run('tar', ['-tzf', join(out, tgz)])).stdout.split('\n').filter((l) => l && !l.endsWith('/'));
    extracted[p.dir] = { root: join(dest, 'package'), files: listing.map((l) => l.replace(/^package\//, '')) };
  }
});

afterAll(async () => {
  if (copy) await removeCopy(copy);
  if (work) await rm(work, { recursive: true, force: true });
});

function targets(manifest) {
  const out = [];
  const walk = (v) => {
    if (typeof v === 'string') out.push(v);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  for (const key of ['main', 'module', 'types']) if (manifest[key]) walk(manifest[key]);
  walk(manifest.exports);
  walk(manifest.bin);
  return out.filter((t) => t.startsWith('./'));
}

describe.each(PACKAGES)('tarball of $name', ({ name, dir }) => {
  const info = () => extracted[dir];
  const manifest = () => JSON.parse(readFileSync(join(info().root, 'package.json'), 'utf8'));
  const hasAuto = dir === 'canvas' || dir === 'gpu';

  it('has the required files', () => {
    const files = info().files;
    for (const f of ['package.json', 'README.md', 'LICENSE-MIT', 'LICENSE-APACHE']) expect(files, f).toContain(f);
    expect(files.some((f) => f.startsWith('dist/'))).toBe(true);
    if (hasAuto) {
      expect(files).toContain('auto.js');
      expect(files).toContain(WASM[dir]);
    }
  });

  it('contains nothing outside the allowed set', () => {
    const allowed = (f) =>
      ['package.json', 'README.md', 'LICENSE-MIT', 'LICENSE-APACHE'].includes(f) || f.startsWith('dist/') || (hasAuto && f === 'auto.js');
    expect(info().files.filter((f) => !allowed(f))).toEqual([]);
  });

  it('every main, module, types, exports and bin target exists', () => {
    const missing = targets(manifest()).filter((t) => !existsSync(join(info().root, t)));
    expect(missing).toEqual([]);
  });

  it('license files equal the root files byte for byte', () => {
    for (const f of ['LICENSE-MIT', 'LICENSE-APACHE']) {
      expect(readFileSync(join(info().root, f)).equals(readFileSync(join(repoRoot, f))), f).toBe(true);
    }
  });

  it('is at the release version', () => {
    expect(manifest()).toMatchObject({ name, version: RELEASE_VERSION, license: 'MIT OR Apache-2.0' });
  });
});
