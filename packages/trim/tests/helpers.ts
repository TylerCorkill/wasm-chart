import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** The release wasm of a package (WART-4's `dist/` file). */
export function readRelease(pkg: 'canvas' | 'gpu'): Uint8Array {
  const file = join(root, 'packages', pkg, 'dist', `${pkg}.wasm`);
  if (!existsSync(file)) throw new Error('run pnpm build first');
  return new Uint8Array(readFileSync(file));
}
