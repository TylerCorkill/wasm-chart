// Tests of the smoke harness helpers (WART-48): the specifier rewrite, the diff check (including the
// trivial-pass case), the tarball dependency rewrite and the argument parser.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkRewrite, copyApp, findTarball, parseArgs, rewriteSpecifier, withTarballs } from './lib.mjs';

const dirs = [];
function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'smoke-test-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeApp(files) {
  const dir = scratch();
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

const APP = {
  'index.html': '<html>\n<script src="/npm/@wasmchart/canvas/auto.js"></script>\n</html>\n',
  'src/main.ts': "import { x } from '@wasmchart/canvas';\nconst y = 1;\nimport { z } from '@wasmchart/canvas';\n",
  'src/other.ts': 'export const none = 1;\n',
  'package.json': '{}\n',
};

describe('rewriteSpecifier', () => {
  it('replaces every occurrence, including the /npm/ path', () => {
    expect(rewriteSpecifier("a '@wasmchart/canvas' b '@wasmchart/canvas'", 'gpu')).toBe("a '@wasmchart/gpu' b '@wasmchart/gpu'");
    expect(rewriteSpecifier('/npm/@wasmchart/canvas/auto.js', 'gpu')).toBe('/npm/@wasmchart/gpu/auto.js');
  });
  it('is the identity for canvas', () => {
    expect(rewriteSpecifier("from '@wasmchart/canvas'", 'canvas')).toBe("from '@wasmchart/canvas'");
  });
});

describe('copyApp and checkRewrite', () => {
  it('rewrites src/ and index.html, leaves package.json alone, and passes the diff check for gpu', () => {
    const app = makeApp(APP);
    const work = scratch();
    copyApp(app, work, 'gpu');
    expect(readFileSync(join(work, 'src/main.ts'), 'utf8')).toContain("from '@wasmchart/gpu'");
    expect(readFileSync(join(work, 'index.html'), 'utf8')).toContain('/npm/@wasmchart/gpu/auto.js');
    expect(readFileSync(join(work, 'package.json'), 'utf8')).toBe('{}\n');
    expect(checkRewrite(app, work, 'gpu')).toBe(3);
  });

  it('passes for canvas with nothing changed', () => {
    const app = makeApp(APP);
    const work = scratch();
    copyApp(app, work, 'canvas');
    expect(checkRewrite(app, work, 'canvas')).toBe(0);
  });

  it('fails the trivial pass: a gpu copy identical to the source', () => {
    const app = makeApp(APP);
    const work = scratch();
    copyApp(app, work, 'canvas'); // the rewrite "did nothing"
    expect(() => checkRewrite(app, work, 'gpu')).toThrow(/identical to the source/);
  });

  it('fails when a changed line does not carry the specifier', () => {
    const app = makeApp(APP);
    const work = scratch();
    copyApp(app, work, 'gpu');
    writeFileSync(join(work, 'src/other.ts'), 'export const none = 2;\n');
    expect(() => checkRewrite(app, work, 'gpu')).toThrow(/src\/other\.ts:1: changed line does not carry the package specifier/);
  });

  it('fails when a line of the copy was rewritten to another package', () => {
    const app = makeApp(APP);
    const work = scratch();
    copyApp(app, work, 'gpu');
    writeFileSync(join(work, 'src/main.ts'), "import { x } from '@wasmchart/other';\nconst y = 1;\nimport { z } from '@wasmchart/gpu';\n");
    expect(() => checkRewrite(app, work, 'gpu')).toThrow(/src\/main\.ts:1/);
  });

  it('fails on an added or removed line and on a file that is not in the source', () => {
    const app = makeApp(APP);
    const work = scratch();
    copyApp(app, work, 'gpu');
    writeFileSync(join(work, 'src/other.ts'), 'export const none = 1;\nextra\n');
    writeFileSync(join(work, 'src/new.ts'), 'x\n');
    expect(() => checkRewrite(app, work, 'gpu')).toThrow(/line count changed[\s\S]*src\/new\.ts: not in the pristine source/);
  });

  it('allows the generated src/spec.ts', () => {
    const app = makeApp(APP);
    const work = scratch();
    copyApp(app, work, 'gpu');
    writeFileSync(join(work, 'src/spec.ts'), 'export const a = 1;\n');
    expect(checkRewrite(app, work, 'gpu')).toBe(3);
  });
});

describe('withTarballs', () => {
  it('replaces only the @wasmchart/* entries and renames the runtime package for gpu', () => {
    const pkg = { name: 'app', dependencies: { '@wasmchart/canvas': '0.0.0', '@wasmchart/vite-plugin': '0.0.0', left: '1.0.0' }, devDependencies: { vite: '8.4.2' } };
    const out = withTarballs(pkg, 'gpu', (name) => `/packs/wasmchart-${name}-0.0.0.tgz`);
    expect(out.dependencies).toEqual({
      '@wasmchart/gpu': 'file:/packs/wasmchart-gpu-0.0.0.tgz',
      '@wasmchart/vite-plugin': 'file:/packs/wasmchart-vite-plugin-0.0.0.tgz',
      left: '1.0.0',
    });
    expect(out.devDependencies).toEqual({ vite: '8.4.2' });
    expect(pkg.dependencies['@wasmchart/canvas']).toBe('0.0.0');
  });
});

describe('findTarball', () => {
  it('finds exactly one tarball per package name', () => {
    const dir = makeApp({ 'wasmchart-canvas-0.0.0.tgz': '', 'wasmchart-vite-plugin-0.0.0.tgz': '' });
    expect(findTarball(dir, 'canvas')).toBe(join(dir, 'wasmchart-canvas-0.0.0.tgz'));
    expect(() => findTarball(dir, 'gpu')).toThrow(/found 0/);
  });
});

describe('parseArgs', () => {
  it('defaults to both charts and trim off', () => {
    expect(parseArgs(['vite-vanilla', '--pkg', 'gpu'])).toEqual({ app: 'vite-vanilla', pkg: 'gpu', charts: 'both', trim: 'off' });
  });
  it('reads every flag', () => {
    expect(parseArgs(['a', '--pkg', 'canvas', '--charts', 'line', '--trim', 'on'])).toEqual({ app: 'a', pkg: 'canvas', charts: 'line', trim: 'on' });
  });
  it('rejects a missing app or pkg, an unknown flag and a bad value', () => {
    expect(() => parseArgs(['a'])).toThrow(/usage/);
    expect(() => parseArgs(['--pkg', 'canvas'])).toThrow(/usage/);
    expect(() => parseArgs(['a', '--pkg', 'x'])).toThrow(/--pkg must be one of canvas\|gpu/);
    expect(() => parseArgs(['a', '--pkg', 'canvas', '--nope'])).toThrow(/unknown flag/);
  });
});
