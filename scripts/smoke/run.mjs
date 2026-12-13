#!/usr/bin/env node
// Runs one smoke app against freshly packed packages (WART-48). Contract: examples/smoke/README.md.
//
//   node scripts/smoke/run.mjs <app> --pkg canvas|gpu [--charts both|line] [--trim on|off]
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRewrite, copyApp, findTarball, hasPacks, parseArgs, withTarballs } from './lib.mjs';
import { pack, packsDir, repoRoot } from './pack.mjs';

const smokeDir = join(repoRoot, 'examples', 'smoke');
const SPEC = 'examples/smoke/tests/smoke.spec.ts';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createNetServer();
    srv.once('error', reject);
    srv.listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Runs a command to the end, teeing stdout and stderr to the terminal and to `logFile`. Resolves with the exit code. */
function runLogged(cmd, args, { cwd, env, logFile }) {
  return new Promise((resolve, reject) => {
    const log = createWriteStream(logFile);
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => {
      process.stdout.write(d);
      log.write(d);
    });
    child.stderr.on('data', (d) => {
      process.stderr.write(d);
      log.write(d);
    });
    child.once('error', reject);
    child.once('close', (code) => log.end(() => resolve(code ?? 1)));
  });
}

async function waitFor200(url, ms) {
  const deadline = Date.now() + ms;
  for (;;) {
    try {
      const res = await fetch(url);
      if (res.status === 200) return;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) throw new Error(`${url} did not answer 200 within ${ms / 1000} s`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

function stop(child) {
  if (child === undefined || child.exitCode !== null) return;
  child.kill('SIGTERM');
}

async function main() {
  const { app, pkg, charts, trim } = parseArgs(process.argv.slice(2));
  const appDir = join(smokeDir, app);
  if (!existsSync(join(appDir, 'package.json'))) throw new Error(`no such smoke app: examples/smoke/${app}`);
  const isHtml = app === 'html-cdn';
  // html-cdn takes no chart or trim switch: it always draws both, untrimmed.
  const effCharts = isHtml ? 'both' : charts;
  const effTrim = isHtml ? 'off' : trim;

  if (!hasPacks(packsDir)) pack();

  const workDir = join(repoRoot, '.smoke', 'work', `${app}-${pkg}-${effCharts}-${effTrim}`);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  copyApp(appDir, workDir, pkg);
  // The shared specs: plain data, no package specifier.
  mkdirSync(join(workDir, 'src'), { recursive: true });
  cpSync(join(smokeDir, 'shared', 'spec.ts'), join(workDir, 'src', 'spec.ts'));
  const changed = checkRewrite(appDir, workDir, pkg);
  console.log(`smoke: specifier rewritten on ${changed} line(s)`);

  const pkgJson = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));
  const settings = { outDir: 'dist', start: null, ...(pkgJson.smoke ?? {}) };
  writeFileSync(
    join(workDir, 'package.json'),
    JSON.stringify(withTarballs(pkgJson, pkg, (name) => findTarball(packsDir, name)), null, 2) + '\n',
  );

  const env = {
    ...process.env,
    SMOKE_CHARTS: effCharts,
    SMOKE_TRIM: effTrim,
    NEXT_TELEMETRY_DISABLED: '1',
    NUXT_TELEMETRY_DISABLED: '1',
    DO_NOT_TRACK: '1',
  };
  const buildLog = join(workDir, 'build.log');

  if (isHtml) {
    // No install: the unpacked runtime tarball is what the page loads from `/npm/@wasmchart/<pkg>/`.
    const tmp = mkdtempSync(join(tmpdir(), 'wasmchart-smoke-'));
    try {
      const tgz = findTarball(packsDir, pkg);
      const res = spawnSync('tar', ['-xzf', tgz, '-C', tmp], { stdio: 'inherit' });
      if (res.status !== 0) throw new Error(`tar failed for ${tgz}`);
      const dest = join(workDir, 'npm', '@wasmchart', pkg);
      mkdirSync(join(dest, '..'), { recursive: true });
      cpSync(join(tmp, 'package'), dest, { recursive: true });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  } else {
    const install = spawnSync('pnpm', ['install', '--ignore-workspace', '--no-frozen-lockfile', '--config.strict-dep-builds=false'], { cwd: workDir, env, stdio: 'inherit' });
    if (install.status !== 0) throw new Error(`pnpm install failed (exit ${install.status})`);
  }

  const code = await runLogged('pnpm', ['--ignore-workspace', 'run', 'build'], { cwd: workDir, env, logFile: buildLog });
  if (code !== 0) throw new Error(`pnpm build failed (exit ${code}); see ${buildLog}`);

  const port = await freePort();
  let server;
  let serverLog;
  let exit = 1;
  try {
    if (settings.start === null || settings.start === undefined) {
      server = spawn(process.execPath, [join(repoRoot, 'scripts', 'smoke', 'serve.mjs'), '--root', join(workDir, settings.outDir), '--port', String(port), '--npm', join(workDir, 'npm')], {
        stdio: 'inherit',
      });
    } else {
      serverLog = createWriteStream(join(workDir, 'server.log'));
      // The app's own binaries (`next`, `nuxt`) are on PATH, as in a package script.
      const path = `${join(workDir, 'node_modules', '.bin')}${delimiter}${env.PATH ?? ''}`;
      server = spawn('sh', ['-c', settings.start], { cwd: workDir, env: { ...env, PATH: path, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
      server.stdout.pipe(serverLog, { end: false });
      server.stderr.pipe(serverLog, { end: false });
    }
    const url = `http://localhost:${port}/`;
    await waitFor200(url, 60_000);

    // gpu runs use chromium-webgpu (T1). CI's software WebGPU reads blank, so CI sets SMOKE_GPU_PROJECT=chromium-webgl2
    // (the gpu package then takes its WebGL2 path; the backend check accepts either).
    const project = pkg === 'gpu' ? (process.env.SMOKE_GPU_PROJECT ?? 'chromium-webgpu') : 'chromium-webgl2';
    const spec = spawnSync(
      'pnpm',
      ['exec', 'playwright', 'test', SPEC, `--project=${project}`, '--retries=0'],
      {
        cwd: repoRoot,
        stdio: 'inherit',
        env: {
          ...env,
          SMOKE_URL: url,
          SMOKE_APP: app,
          SMOKE_PKG: pkg,
          SMOKE_CHARTS: effCharts,
          SMOKE_TRIM: effTrim,
          SMOKE_WORKDIR: workDir,
        },
      },
    );
    exit = spec.status ?? 1;
  } finally {
    stop(server);
    serverLog?.end();
  }
  return exit;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`smoke: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    },
  );
}
