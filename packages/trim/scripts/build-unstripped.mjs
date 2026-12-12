#!/usr/bin/env node
// Builds the canvas wasm without wasm-opt, names kept: the input of the size measurement
// (measure-trim.mjs). Run `pnpm build:wasm` first; it leaves target/wasm-build/canvas.wasm.
//   -> target/wasm-build/unstripped/canvas_bg.wasm
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lockedWasmBindgenVersion } from '../../../scripts/build-wasm.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const INPUT = join(root, 'target', 'wasm-build', 'canvas.wasm');
export const OUT_DIR = join(root, 'target', 'wasm-build', 'unstripped');
export const UNSTRIPPED = join(OUT_DIR, 'canvas_bg.wasm');

/** Runs the pinned wasm-bindgen CLI on the cargo output, with no wasm-opt. Returns the output path. */
export function buildUnstripped() {
  if (!existsSync(INPUT)) throw new Error('run pnpm build:wasm first');
  const version = spawnSync('wasm-bindgen', ['--version'], { encoding: 'utf8' });
  const want = lockedWasmBindgenVersion();
  if (version.error || version.status !== 0) {
    throw new Error(`wasm-bindgen-cli not found; run: cargo install wasm-bindgen-cli --version ${want} --locked`);
  }
  const have = version.stdout.trim().split(/\s+/)[1];
  if (have !== want) {
    throw new Error(`wasm-bindgen-cli ${have} does not match crate ${want}; run: cargo install wasm-bindgen-cli --version ${want} --locked`);
  }
  const args = [INPUT, '--target', 'web', '--out-dir', OUT_DIR, '--out-name', 'canvas'];
  const res = spawnSync('wasm-bindgen', args, { cwd: root, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`wasm-bindgen ${args.join(' ')} failed:\n${res.stderr}${res.stdout}`);
  return UNSTRIPPED;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(buildUnstripped());
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
