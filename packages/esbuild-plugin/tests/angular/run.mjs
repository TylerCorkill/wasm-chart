// `pnpm --filter @wasmchart/esbuild-plugin test:angular`: builds the plugin, runs the production
// `ng build` of each Angular fixture with its own `--base-href`, then one Playwright run that visits
// both builds on port 4178 (root config `webServer`, enabled by WASMCHART_ANGULAR=1).
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const repoRoot = join(pkgRoot, '..', '..');
const MAJORS = ['21', '22'];

function run(cmd, args, cwd, env = {}) {
  const res = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
  if (res.status !== 0) {
    console.error(`test:angular: ${cmd} ${args.join(' ')} failed (exit ${res.status ?? res.signal})`);
    process.exit(res.status ?? 1);
  }
}

run('pnpm', ['--filter', '@wasmchart/esbuild-plugin', 'build'], repoRoot);
for (const major of MAJORS) {
  const app = `angular-${major}-line-only`;
  const dir = join(pkgRoot, 'tests', 'fixtures', app);
  rmSync(join(dir, 'dist'), { recursive: true, force: true });
  rmSync(join(dir, '.angular'), { recursive: true, force: true });
  run('pnpm', ['exec', 'ng', 'build', '--base-href', `/${app}/dist/app/browser/`], dir);
}
run('pnpm', ['exec', 'playwright', 'test', '--project=chromium-webgl2', 'packages/esbuild-plugin/tests/browser/angular.spec.ts'], repoRoot, { WASMCHART_ANGULAR: '1' });
