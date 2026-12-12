import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const cliRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const repoRoot = join(cliRoot, '..', '..');
export const cliBin = join(cliRoot, 'dist', 'cli.js');
export const assertExports = join(repoRoot, 'packages', 'trim', 'bin', 'assert-exports.mjs');
export const preparedDir = join(cliRoot, 'tests', '.tmp', 'next-turbopack-line-only');

export interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

// The CLI's trimming makes `wasmchart-trim-*` temp directories. Give it a private TMPDIR so the
// @wasmchart/trim test that counts those directories in the shared one is not disturbed when both run in parallel.
const scratch = mkdtempSync(join(tmpdir(), 'wasmchart-cli-scratch-'));

/** Runs the built CLI (`pnpm build` / the `pretest` build first) in `cwd`. */
export function runCli(cwd: string, args: string[]): CliResult {
  const res = spawnSync(process.execPath, [cliBin, ...args], { cwd, encoding: 'utf8', env: { ...process.env, TMPDIR: scratch } });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

export function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'wasmchart-cli-'));
}

/** Copies `from` to `<fresh temp dir>/<name>` (symlinks kept as links) and returns the temp dir. */
export function copyToTemp(from: string, name = '.next'): string {
  const dir = tempDir();
  cpSync(from, join(dir, name), { recursive: true, verbatimSymlinks: true });
  return dir;
}

/** Every file under `dir` except `cache/`, as `relative path -> sha256 + mode`, sorted. */
export function snapshot(dir: string): string {
  const lines: string[] = [];
  const visit = (abs: string, rel: string) => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (rel === '' && e.name === 'cache') continue;
      if (e.isDirectory()) visit(join(abs, e.name), r);
      else if (e.isFile()) {
        const hash = createHash('sha256').update(readFileSync(join(abs, e.name))).digest('hex');
        lines.push(`${r} ${hash} ${(statSync(join(abs, e.name)).mode & 0o777).toString(8)}`);
      }
    }
  };
  visit(dir, '');
  return lines.sort().join('\n');
}

/** Every file path under `dir` (relative), recursively. */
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

export function write(file: string, data: string | Uint8Array): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}

const dist = (pkg: 'canvas' | 'gpu') => join(repoRoot, 'packages', pkg, 'dist', `${pkg}.wasm`);

/**
 * A synthetic `.next`-like tree in a fresh temp dir: the release wasm files at the locations WART-55 names
 * and a minified client chunk that contains the line marker. Returns `{ root, dir }` (`dir` is `root/.next`).
 */
export function syntheticTree(opts: { canvas?: string; gpu?: string; marker?: boolean } = {}): { root: string; dir: string } {
  const { canvas = 'canvas.aaaaaaaaaaaaa.wasm', gpu = 'gpu.bbbbbbbbbbbbb.wasm', marker = true } = opts;
  const root = tempDir();
  const dir = join(root, '.next');
  write(join(dir, 'static', 'media', canvas), readFileSync(dist('canvas')));
  if (gpu) write(join(dir, 'static', 'media', gpu), readFileSync(dist('gpu')));
  const refs = [canvas, gpu].filter(Boolean).map((n) => `"/_next/static/media/${n}"`).join(',');
  write(
    join(dir, 'static', 'chunks', 'app.js'),
    `(self.TURBOPACK=self.TURBOPACK||[]).push([function(){var m=${marker ? '"wasmchart:chart:line"' : '"none"'};return[${refs}]}]);\n`,
  );
  return { root, dir };
}
