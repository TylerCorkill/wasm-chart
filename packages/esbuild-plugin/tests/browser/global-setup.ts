import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const fixtures = join(pkgRoot, 'tests', 'fixtures');

/** The plain fixtures, as served by the port-4177 `webServer` at `/<name>/dist-pw/index.html`. */
export const PLAIN_FIXTURES = ['line-only', 'histogram-only', 'auto'];

/**
 * Playwright `globalSetup` (WART-46): builds every plain fixture once with esbuild-latest, the canvas
 * package and the built plugin into the git-ignored `tests/fixtures/<name>/dist-pw/`, and copies the
 * fixture's `index.html` there. Needs `pnpm build` to have run (plugin and canvas `dist/`).
 */
export default async function globalSetup(): Promise<void> {
  const pluginEntry = join(pkgRoot, 'dist', 'index.js');
  if (!existsSync(pluginEntry)) throw new Error('@wasmchart/esbuild-plugin is not built: run pnpm build first');
  const { build } = await import('esbuild-latest');
  const { default: wasmchart } = (await import(pluginEntry)) as { default: () => import('esbuild').Plugin };
  for (const name of PLAIN_FIXTURES) {
    const dir = join(fixtures, name);
    const outdir = join(dir, 'dist-pw');
    rmSync(outdir, { recursive: true, force: true });
    await build({
      entryPoints: [join(dir, 'main.ts')],
      absWorkingDir: dir,
      bundle: true,
      format: 'esm',
      outdir,
      logLevel: 'warning',
      plugins: [wasmchart()],
    });
    mkdirSync(outdir, { recursive: true });
    copyFileSync(join(dir, 'index.html'), join(outdir, 'index.html'));
  }
}
