// Shared by dry-run.mjs, check-names.mjs and tarballs.test.mjs (WART-54).
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The six public packages: npm name and directory under packages/. */
export const PACKAGES = [
  { name: '@wasmchart/canvas', dir: 'canvas' },
  { name: '@wasmchart/gpu', dir: 'gpu' },
  { name: '@wasmchart/vite-plugin', dir: 'vite-plugin' },
  { name: '@wasmchart/webpack-plugin', dir: 'webpack-plugin' },
  { name: '@wasmchart/esbuild-plugin', dir: 'esbuild-plugin' },
  { name: '@wasmchart/cli', dir: 'cli' },
];

/** The version `changeset version` produces from the one `minor` changeset on 0.0.0 packages. */
export const RELEASE_VERSION = '0.1.0';

/** Packages whose `dist/` is missing (the pipeline never builds, except the tarball test). */
export function missingDists(root = repoRoot) {
  return PACKAGES.filter((p) => !existsSync(join(root, 'packages', p.dir, 'dist'))).map((p) => p.name);
}

/** Changeset files waiting to be versioned (everything in .changeset/ but the README). */
export async function pendingChangesets(root = repoRoot) {
  const files = await readdir(join(root, '.changeset'));
  return files.filter((f) => f.endsWith('.md') && f !== 'README.md');
}

/** Runs a command, never through a shell. Rejects with the captured output on a non-zero exit. */
export async function run(cmd, args, options = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, { maxBuffer: 64 * 1024 * 1024, ...options });
    return { code: 0, stdout, stderr };
  } catch (err) {
    if (options.allowFailure) {
      return { code: typeof err.code === 'number' ? err.code : 1, stdout: err.stdout ?? '', stderr: err.stderr ?? String(err.message) };
    }
    const e = new Error(`${cmd} ${args.join(' ')} failed\n${err.stdout ?? ''}\n${err.stderr ?? err.message}`);
    e.stdout = err.stdout;
    e.stderr = err.stderr;
    throw e;
  }
}

/**
 * A throwaway copy of the checkout: node_modules and the built dist/ included (no reinstall), `.git`,
 * the cargo `target` directory and `.claude` left out, so it works without git. The pnpm symlinks are
 * copied verbatim; if they do not resolve in the copy, the caller falls back to an offline install.
 */
export async function makeThrowawayCopy(root = repoRoot) {
  const dest = await mkdtemp(join(tmpdir(), 'wasmchart-release-'));
  const skip = new Set(['.git', 'target', '.claude']);
  await cp(root, dest, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (src) => {
      const rel = relative(root, src);
      if (rel === '') return true;
      return !skip.has(rel.split(sep)[0]) && basename(src) !== '.DS_Store';
    },
  });
  await ensureResolvable(dest);
  return dest;
}

async function ensureResolvable(dir) {
  const probe = await run('pnpm', ['changeset', '--version'], { cwd: dir, allowFailure: true });
  if (probe.code === 0) return;
  await run('pnpm', ['install', '--offline', '--frozen-lockfile'], { cwd: dir });
}

export async function removeCopy(dir) {
  await rm(dir, { recursive: true, force: true });
}

/** `pnpm changeset version` in `dir`, with every pending changeset applied. */
export async function changesetVersion(dir) {
  return run('pnpm', ['changeset', 'version'], { cwd: dir });
}
