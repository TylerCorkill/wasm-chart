import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, test } from 'vitest';

// What `pnpm pack` ships for the `element` and `auto` entries (WART-42), read from the extracted
// tarballs in `.static/` that `prepare-static.mjs` makes (CI runs it after the build; a local run
// makes it here when it is missing). Needs `pnpm build` first.
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PACKAGES = ['canvas', 'gpu'] as const;
const dirOf = (pkg: string) => join(root, '.static', 'npm', '@wasmchart', pkg);

beforeAll(() => {
  if (PACKAGES.every((pkg) => existsSync(join(dirOf(pkg), 'package.json')))) return;
  const res = spawnSync('node', [join(root, 'packages/conformance/scripts/prepare-static.mjs')], { cwd: root, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`prepare-static failed: ${res.stderr}`);
}, 120_000);

describe.each(PACKAGES)('@wasmchart/%s tarball', (pkg) => {
  test('has the root auto.js and exports for ./element, ./auto and ./auto.js', () => {
    const dir = dirOf(pkg);
    expect(readFileSync(join(dir, 'auto.js'), 'utf8').trim()).toBe("export * from './dist/auto.js';");
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      exports: Record<string, unknown>;
      sideEffects: string[];
    };
    for (const key of ['./element', './auto', './auto.js']) expect(manifest.exports).toHaveProperty(key);
    expect(manifest.sideEffects.sort()).toEqual(['./dist/auto.js', './dist/element.js']);
    expect(existsSync(join(dir, 'dist', `${pkg}.wasm`))).toBe(true);
  });

  test.each(['index', 'element', 'auto'])('importing dist/%s.js in Node throws nothing', async (entry) => {
    const mod = (await import(pathToFileURL(join(dirOf(pkg), 'dist', `${entry}.js`)).href)) as Record<string, unknown>;
    if (entry === 'index') expect(typeof mod['defineElement']).toBe('function');
    else expect(Object.keys(mod)).toEqual([]);
  });
});
