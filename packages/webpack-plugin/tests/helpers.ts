import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import webpack, { type Configuration, type Stats, type WebpackPluginInstance } from 'webpack';
import WasmchartPlugin, { type WasmchartPluginOptions } from '../dist/index.js';

// The plugin makes `wasmchart-trim-*` temp directories in this process. A private TMPDIR keeps the @wasmchart/trim
// test that counts those directories in the shared one undisturbed when both run in parallel.
process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'wasmchart-webpack-scratch-'));

export const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const repoRoot = join(pluginRoot, '..', '..');
export const assertExports = join(repoRoot, 'packages', 'trim', 'bin', 'assert-exports.mjs');

export type Fixture = 'line-only' | 'histogram-only' | 'auto';

export interface BuildOptions {
  fixture: Fixture;
  pkg?: 'canvas' | 'gpu';
  /** The plugin's options; `null` builds without the plugin. Default: the plugin with its defaults. */
  plugin?: WasmchartPluginOptions | null;
  mode?: 'production' | 'development';
  /** The webpack config `name` (a Next.js server compiler is called `server`). */
  name?: string;
  realContentHash?: boolean;
  extraPlugins?: WebpackPluginInstance[];
  /** Output directory; default a fresh temp directory. */
  outDir?: string;
}

export interface BuildResult {
  outDir: string;
  stats: Stats;
  warnings: string[];
  /** Every output file, relative and `/`-separated, sorted. */
  files: string[];
}

/** Every file under `dir` (relative, sorted). */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const visit = (abs: string, rel: string) => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) visit(join(abs, e.name), r);
      else if (e.isFile()) out.push(r);
    }
  };
  visit(dir, '');
  return out.sort();
}

/** The wasm files of an output directory. */
export function wasmFiles(dir: string): string[] {
  return listFiles(dir).filter((f) => f.endsWith('.wasm'));
}

/** Builds a fixture with webpack's Node API. Rejects when the build has errors. */
export async function build(opts: BuildOptions): Promise<BuildResult> {
  const { fixture, pkg = 'canvas', plugin = {}, mode = 'production', name, realContentHash, extraPlugins = [] } = opts;
  const outDir = opts.outDir ?? mkdtempSync(join(tmpdir(), 'wasmchart-webpack-'));
  const makeConfig = (await import(pathToFileURL(join(pluginRoot, 'tests', 'fixtures', fixture, 'webpack.config.js')).href))
    .default as (env: Record<string, string>) => Configuration;
  const base = makeConfig({ CHART_PKG: pkg });
  const config: Configuration = {
    ...base,
    mode,
    ...(name === undefined ? {} : { name }),
    output: { ...base.output, path: outDir },
    ...(realContentHash === undefined ? {} : { optimization: { realContentHash } }),
    plugins: [...(base.plugins ?? []), ...(plugin === null ? [] : [new WasmchartPlugin(plugin)]), ...extraPlugins],
  };
  const stats = await new Promise<Stats>((resolve, reject) => {
    const compiler = webpack(config);
    compiler.run((err, s) => {
      compiler.close(() => {
        if (err) reject(err);
        else resolve(s!);
      });
    });
  });
  if (stats.hasErrors()) throw new Error(stats.toString({ all: false, errors: true }));
  const warnings = stats.compilation.warnings.map((w) => w.message);
  return { outDir, stats, warnings, files: listFiles(outDir) };
}

/** `assert-exports.mjs` on a wasm file; returns `{ status, stderr }`. */
export function assertWasm(file: string, flags: string[]): { status: number | null; stderr: string; stdout: string } {
  const res = spawnSync(process.execPath, [assertExports, file, ...flags], { encoding: 'utf8' });
  return { status: res.status, stderr: res.stderr, stdout: res.stdout };
}

/** Every output file except `.map` files that contains `needle` (as text). */
export function filesContaining(dir: string, needle: string): string[] {
  return listFiles(dir)
    .filter((f) => !f.endsWith('.map'))
    .filter((f) => readFileSync(join(dir, f)).includes(needle));
}

/** `relative path -> bytes` of every file, for byte-for-byte comparisons. */
export function readAll(dir: string): Map<string, Buffer> {
  return new Map(listFiles(dir).map((f) => [f, readFileSync(join(dir, f))]));
}
