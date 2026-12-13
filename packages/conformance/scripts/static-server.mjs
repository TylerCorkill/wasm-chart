#!/usr/bin/env node
// A small static file server with no dependencies (WART-42). It serves the extracted `pnpm pack`
// tarballs that `prepare-static.mjs` makes, as a CDN would: `/npm/@wasmchart/<pkg>/...` plus the
// pages at `/index.html` and `/index-gpu.html`. WART-48 may reuse it.
//
//   node static-server.mjs --root <dir>
//
// The port comes from the environment variable WASMCHART_STATIC_PORT (default 4180). Files are
// served as they are, with no CORS headers (same origin); a missing file is a 404 and a directory
// has no listing (a path ending in `/` serves that directory's index.html, WART-46).
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
};

const args = process.argv.slice(2);
const at = args.indexOf('--root');
if (at < 0 || args[at + 1] === undefined) {
  console.error('usage: node static-server.mjs --root <dir>');
  process.exit(1);
}
const root = resolve(args[at + 1]);
const port = Number(process.env.WASMCHART_STATIC_PORT ?? 4180);

/** The file a URL path names under `root`, or `undefined`. Never leaves `root`. */
function fileFor(urlPath) {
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

const server = createServer((req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://localhost');
  const file = fileFor(pathname);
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

server.listen(port, () => console.log(`static-server: ${root} on http://localhost:${port}/`));
