#!/usr/bin/env node
// The static server of the smoke harness (WART-48), `node:http` only.
//
//   node serve.mjs --root <dir> --port <n> [--npm <dir>]
//
// Serves `<dir>` (a path ending in `/` serves that directory's index.html). With `--npm`, the URL
// `/npm/@wasmchart/<pkg>/<path>` maps to `<npm>/@wasmchart/<pkg>/<path>` (the unpacked tarball's
// `package/` contents), jsDelivr's path layout. `.wasm` is `application/wasm`. Nothing outside the
// two roots is served; a missing file is a 404.
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

/** The file `urlPath` names under `root`, or `undefined`. Never leaves `root`. */
export function fileFor(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return undefined;
  }
  const rel = decoded.endsWith('/') ? `${decoded}index.html` : decoded;
  const file = normalize(join(root, rel));
  if (file !== root && !file.startsWith(root + sep)) return undefined;
  try {
    return statSync(file).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}

export function createSmokeServer({ root, npm }) {
  const rootDir = resolve(root);
  const npmDir = npm === undefined ? undefined : resolve(npm);
  return createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    let file;
    if (npmDir !== undefined && pathname.startsWith('/npm/')) file = fileFor(npmDir, pathname.slice('/npm'.length));
    file ??= fileFor(rootDir, pathname);
    if (file === undefined || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'content-length': statSync(file).size,
      'cache-control': 'no-store',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const root = get('--root');
  const port = Number(get('--port'));
  if (root === undefined || !Number.isInteger(port)) {
    console.error('usage: node serve.mjs --root <dir> --port <n> [--npm <dir>]');
    process.exit(1);
  }
  createSmokeServer({ root, npm: get('--npm') }).listen(port, () => console.log(`serve: ${resolve(root)} on http://localhost:${port}/`));
}
