import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createLogger, mergeConfig, type InlineConfig, type Plugin } from 'vite';
import { fixtureConfig, type FixtureOptions, type Pkg } from '../fixtures/config';

export type { Pkg };

const here = dirname(fileURLToPath(import.meta.url));
export const pluginRoot = join(here, '..', '..');
export const repoRoot = join(pluginRoot, '..', '..');
export const assertExports = join(repoRoot, 'packages', 'trim', 'bin', 'assert-exports.mjs');

/** The built wasm of a package, the input of every build. */
export const distWasm = (pkg: Pkg): Buffer => readFileSync(join(repoRoot, 'packages', pkg, 'dist', `${pkg}.wasm`));

export function tempDir(prefix = 'wasmchart-vite-'): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

/** Every file under `dir`, as path (posix, relative) to bytes. */
export function readTree(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.set(relative(dir, p).split('\\').join('/'), readFileSync(p));
    }
  };
  walk(dir);
  return out;
}

export const wasmFiles = (tree: Map<string, Buffer>): string[] => [...tree.keys()].filter((f) => f.endsWith('.wasm'));

export interface BuildResult {
  outDir: string;
  tree: Map<string, Buffer>;
  /** Messages seen by the logger (`warn`) and by `onwarn`, and `info` lines. */
  warnings: string[];
  infos: string[];
}

export interface BuildOptions extends FixtureOptions {
  /** Merged over the fixture config. */
  config?: InlineConfig;
  /** Extra plugins (after the fixture's). */
  plugins?: Plugin[];
}

/** Runs a real Vite `build()` of a fixture into a fresh temp directory. */
export async function buildFixture(name: string, options: BuildOptions = {}): Promise<BuildResult> {
  const outDir = tempDir();
  const warnings: string[] = [];
  const infos: string[] = [];
  const logger = createLogger('silent');
  const base = fixtureConfig(name, options);
  const config = mergeConfig(base, {
    configFile: false,
    plugins: options.plugins ?? [],
    customLogger: {
      ...logger,
      warn: (m: string) => void warnings.push(m),
      info: (m: string) => void infos.push(m),
    },
    build: {
      outDir,
      emptyOutDir: true,
      rollupOptions: { onwarn: (w: { message?: string } | string) => void warnings.push(typeof w === 'string' ? w : (w.message ?? '')) },
    },
  });
  await build(mergeConfig(config, options.config ?? {}));
  return { outDir, tree: readTree(outDir), warnings, infos };
}

/** `assert-exports.mjs` of @wasmchart/trim on a wasm file (the CI assertion of the ticket). */
export function assertWasmExports(file: string, present: string[], absent: string[]): { status: number | null; stderr: string } {
  const args = [assertExports, file];
  if (present.length > 0) args.push('--present', present.join(','));
  if (absent.length > 0) args.push('--absent', absent.join(','));
  const res = spawnSync(process.execPath, args, { encoding: 'utf8' });
  return { status: res.status, stderr: res.stderr };
}

/** Writes one wasm file of `tree` to a temp directory and returns its path. */
export function writeTemp(bytes: Uint8Array, name = 'in.wasm'): string {
  const dir = tempDir('wasmchart-vite-file-');
  const file = join(dir, name);
  writeFileSync(file, bytes);
  return file;
}

/** Copies the stub packages and sources to a temp directory, with the given wasm files next to the stubs. */
export function prepareStubs(wasm: { canvas: Uint8Array; gpu: Uint8Array }): string {
  const dir = tempDir('wasmchart-vite-stubs-');
  cpSync(join(pluginRoot, 'tests', 'fixtures', 'stubs'), dir, { recursive: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'canvas.wasm'), wasm.canvas);
  writeFileSync(join(dir, 'gpu.wasm'), wasm.gpu);
  return dir;
}
