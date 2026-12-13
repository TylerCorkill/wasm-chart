// Locally, the tests need `dist/` of @wasmchart/canvas and gpu (and their wasm) next to the plugin's
// own build: `pnpm -w build` makes all of them. In CI the job downloads the wasm and `dist/`
// artifacts of the `build` job (there is no Rust toolchain there), so only the plugin is built.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.env.CI ? ['--filter', '@wasmchart/esbuild-plugin', 'build'] : ['-w', 'build'];
const res = spawnSync('pnpm', args, { cwd: root, stdio: 'inherit' });
process.exit(res.status ?? 1);
