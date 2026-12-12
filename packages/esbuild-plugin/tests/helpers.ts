import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as Esbuild from 'esbuild';
import wasmchart, { type WasmchartOptions } from '../dist/index.js';

// Trimming makes `wasmchart-trim-*` temp directories. Give it a private TMPDIR so the @wasmchart/trim test
// that counts those directories in the shared one is not disturbed when both run in parallel.
process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'wasmchart-esbuild-scratch-'));

export const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const repoRoot = join(pkgRoot, '..', '..');
export const fixtures = join(pkgRoot, 'tests', 'fixtures');
export const assertExports = join(repoRoot, 'packages', 'trim', 'bin', 'assert-exports.mjs');

/** The two esbuild versions every plain test runs against (D21), as pnpm aliases. */
export const ESBUILD_VERSIONS = ['esbuild-latest', 'esbuild-prev'] as const;
export type EsbuildAlias = (typeof ESBUILD_VERSIONS)[number];

export async function esbuildOf(alias: EsbuildAlias): Promise<typeof Esbuild> {
  return (await import(alias)) as typeof Esbuild;
}

export type Pkg = 'canvas' | 'gpu';

export interface RunOptions {
  esbuild: EsbuildAlias;
  fixture: string;
  /** Which package's wasm the bundle loads: `gpu` aliases `@wasmchart/canvas` to `@wasmchart/gpu`. */
  pkg?: Pkg;
  write?: boolean;
  plugin?: WasmchartOptions;
  /** Test-only plugins listed before the wasmchart plugin. */
  before?: Esbuild.Plugin[];
  extra?: Partial<Esbuild.BuildOptions>;
  /** Leave the wasmchart plugin out. */
  withoutPlugin?: boolean;
}

export interface RunResult {
  outdir: string;
  result: Esbuild.BuildResult;
  /** File names directly in `outdir`, sorted. */
  files: string[];
}

/** A fresh, empty directory (never the fixture folder, so nothing races with Playwright). */
export function freshDir(prefix = 'wasmchart-esbuild-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export async function run(opts: RunOptions): Promise<RunResult> {
  const esbuild = await esbuildOf(opts.esbuild);
  const outdir = freshDir();
  const dir = join(fixtures, opts.fixture);
  const result = await esbuild.build({
    entryPoints: [join(dir, 'main.ts')],
    absWorkingDir: dir,
    bundle: true,
    format: 'esm',
    outdir,
    write: opts.write ?? true,
    logLevel: 'silent',
    ...(opts.pkg === 'gpu' ? { alias: { '@wasmchart/canvas': '@wasmchart/gpu' } } : {}),
    plugins: [...(opts.before ?? []), ...(opts.withoutPlugin ? [] : [wasmchart(opts.plugin)])],
    ...opts.extra,
  });
  return { outdir, result, files: opts.write === false ? [] : readdirSync(outdir).sort() };
}

/** The `<pkg>-<hash>.wasm` files in `files`. */
export function wasmFiles(files: string[], pkg: Pkg): string[] {
  return files.filter((f) => new RegExp(`^${pkg}-[0-9a-f]{8}\\.wasm$`).test(f));
}

/** Runs `assert-exports.mjs`; returns its exit status and stderr. */
export function check(file: string, flags: string[]): { status: number | null; stderr: string } {
  const res = spawnSync(process.execPath, [assertExports, file, ...flags], { encoding: 'utf8' });
  return { status: res.status, stderr: res.stderr };
}
