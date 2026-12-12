#!/usr/bin/env node
// A tiny static server for the Playwright spec (WART-45, T1): serves `tests/.out/` on port 4175 (`/` answers 200
// so the `webServer` readiness check passes). If `.out/line-only-canvas/` is missing it is built first, which needs
// `pnpm build` to have run for the canvas package: the trim package and this plugin are built here when needed.
// The output is not rebuilt when it already exists: delete `tests/.out/` after changing the plugin or a fixture.
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pluginRoot = join(here, '..');
const repoRoot = join(pluginRoot, '..', '..');
const out = join(here, '.out');
const target = join(out, 'line-only-canvas');
const PORT = 4175;

function run(cmd, args) {
  const res = spawnSync(cmd, args, { cwd: repoRoot, stdio: ['ignore', 'inherit', 'inherit'] });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${res.status})`);
}

async function ensureBuilt() {
  if (existsSync(join(target, 'index.html'))) return;
  if (!existsSync(join(repoRoot, 'packages', 'canvas', 'dist', 'canvas.wasm'))) throw new Error('run pnpm build first');
  run('pnpm', ['--filter', '@wasmchart/trim', 'build']);
  run('pnpm', ['--filter', '@wasmchart/webpack-plugin', 'build']);
  const { default: webpack } = await import(pathToFileURL(join(pluginRoot, 'node_modules', 'webpack', 'lib', 'index.js')).href);
  const { default: WasmchartPlugin } = await import(pathToFileURL(join(pluginRoot, 'dist', 'index.js')).href);
  const makeConfig = (await import(pathToFileURL(join(here, 'fixtures', 'line-only', 'webpack.config.js')).href)).default;
  const config = makeConfig({ CHART_PKG: 'canvas' });
  config.output = { ...config.output, path: target };
  config.plugins = [...config.plugins, new WasmchartPlugin()];
  await new Promise((resolve, reject) => {
    const compiler = webpack(config);
    compiler.run((err, stats) => {
      compiler.close(() => {
        if (err) reject(err);
        else if (stats.hasErrors()) reject(new Error(stats.toString({ all: false, errors: true })));
        else resolve(undefined);
      });
    });
  });
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
};

function fileFor(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return undefined;
  }
  const file = normalize(join(out, decoded));
  if (!file.startsWith(out + sep)) return undefined;
  try {
    return statSync(file).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}

await ensureBuilt();
createServer((req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://localhost');
  if (pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('wasmchart webpack plugin fixtures: /line-only-canvas/index.html');
    return;
  }
  const file = fileFor(pathname);
  if (file === undefined) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`serving ${out} on http://localhost:${PORT}/`));
