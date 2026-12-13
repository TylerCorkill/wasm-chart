import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { assertWasm, pluginRoot, repoRoot, wasmFiles } from './helpers';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

function run(cmd: string, args: string[], cwd: string): string {
  const res = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed:\n${res.stdout}\n${res.stderr}`);
  return res.stdout;
}

/**
 * `pnpm pack` of the package, extracted into `<project>/node_modules/@wasmchart/webpack-plugin`, with the
 * workspace's `webpack` and `binaryen` symlinked next to it (no network).
 */
function tempProject(): string {
  const work = mkdtempSync(join(tmpdir(), 'wasmchart-webpack-pack-'));
  const packs = join(work, 'pack');
  mkdirSync(packs);
  run('pnpm', ['pack', '--pack-destination', packs], pluginRoot);
  const tarball = readdirSync(packs).find((f) => f.endsWith('.tgz'));
  if (tarball === undefined) throw new Error('pnpm pack made no tarball');

  const project = join(work, 'project');
  const modules = join(project, 'node_modules');
  const installed = join(modules, '@wasmchart', 'webpack-plugin');
  mkdirSync(installed, { recursive: true });
  run('tar', ['-xzf', join(packs, tarball), '-C', installed, '--strip-components=1'], work);
  for (const dep of ['webpack', 'binaryen']) symlinkSync(realpathSync(join(pluginRoot, 'node_modules', dep)), join(modules, dep));

  cpSync(join(pluginRoot, 'tests', 'fixtures', 'line-only', 'src'), join(project, 'src'), { recursive: true });
  return project;
}

/** The config shared by both module systems; the workspace's canvas package stands in for the installed one. */
const SETTINGS = `{
  mode: 'production',
  context: __dirname,
  entry: './src/index.js',
  output: { path: path.join(__dirname, OUT) },
  resolve: { alias: { '@wasmchart/canvas': ${JSON.stringify(join(repoRoot, 'packages', 'canvas', 'dist', 'index.js'))} } },
  performance: false,
}`;

describe('the packed package', () => {
  it('works with require() in a CJS config and import in an ESM config', () => {
    const project = tempProject();
    writeFileSync(
      join(project, 'build.cjs'),
      `const path = require('node:path');
const webpack = require('webpack');
const WasmchartPlugin = require('@wasmchart/webpack-plugin');
const OUT = 'out-cjs';
if (typeof WasmchartPlugin !== 'function') throw new Error('require() did not return the class');
webpack({ ...${SETTINGS}, plugins: [new WasmchartPlugin()] }).run((err, stats) => {
  if (err || stats.hasErrors() || stats.hasWarnings()) { console.error(err || stats.toString()); process.exit(1); }
});
`,
    );
    writeFileSync(
      join(project, 'build.mjs'),
      `import path from 'node:path';
import { fileURLToPath } from 'node:url';
import webpack from 'webpack';
import WasmchartPlugin from '@wasmchart/webpack-plugin';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = 'out-esm';
webpack({ ...${SETTINGS}, plugins: [new WasmchartPlugin()] }).run((err, stats) => {
  if (err || stats.hasErrors() || stats.hasWarnings()) { console.error(err || stats.toString()); process.exit(1); }
});
`,
    );
    for (const [script, out] of [['build.cjs', 'out-cjs'], ['build.mjs', 'out-esm']] as const) {
      run(process.execPath, [script], project);
      const files = wasmFiles(join(project, out));
      expect(files, script).toHaveLength(1);
      const check = assertWasm(join(project, out, files[0]!), ['--present', 'line_build', '--absent', 'histogram_build']);
      expect(check.stderr, script).toBe('');
      expect(check.status, script).toBe(0);
    }
  });
});
