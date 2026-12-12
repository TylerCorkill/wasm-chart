#!/usr/bin/env node
// Builds wasmchart-wasm into canvas.wasm and gpu.wasm (+ wasm-bindgen glue), optimises them
// with wasm-opt and reports their sizes. Also a module: `buildWasm` is reused by WART-1 and WART-6.
//
// Direct run (`pnpm build:wasm`): builds both packages into packages/<pkg>/wasm/, prints a
// size table and writes reports/wasm-sizes.json. Importing this file builds nothing.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// What current Rust emits by default for wasm32-unknown-unknown.
const WASM_OPT_FEATURES = [
  '--enable-bulk-memory',
  '--enable-mutable-globals',
  '--enable-nontrapping-float-to-int',
  '--enable-sign-ext',
  '--enable-reference-types',
  '--enable-multivalue',
];

/** Runs a command; throws an Error with the command and its stderr on failure. */
function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', ...opts });
  const printable = [cmd, ...args].join(' ');
  if (res.error) {
    const err = new Error(`${printable} failed: ${res.error.message}`);
    err.code = res.error.code;
    throw err;
  }
  if (res.status !== 0) {
    throw new Error(`${printable} failed (exit ${res.status}):\n${res.stderr ?? ''}${res.stdout ?? ''}`);
  }
  return res.stdout;
}

/** The wasm-bindgen version pinned in Cargo.lock. */
export function lockedWasmBindgenVersion() {
  const lock = readFileSync(join(root, 'Cargo.lock'), 'utf8');
  const m = lock.match(/\[\[package\]\]\nname = "wasm-bindgen"\nversion = "([^"]+)"/);
  if (!m) throw new Error('could not find wasm-bindgen in Cargo.lock');
  return m[1];
}

/** Bare version of the installed wasm-bindgen CLI; throws the install hint if it is missing or differs. */
function checkWasmBindgenCli() {
  const want = lockedWasmBindgenVersion();
  let out;
  try {
    out = run('wasm-bindgen', ['--version']);
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`wasm-bindgen-cli not found; run: cargo install wasm-bindgen-cli --version ${want} --locked`);
    }
    throw err;
  }
  const have = out.trim().split(/\s+/)[1];
  if (have !== want) {
    throw new Error(
      `wasm-bindgen-cli ${have} does not match crate ${want}; run: cargo install wasm-bindgen-cli --version ${want} --locked`,
    );
  }
  return have;
}

/**
 * Builds one crate to wasm, runs wasm-bindgen and wasm-opt, and returns the output paths and sizes.
 * @param {{ crate: string, features: string[], outDir: string, outName: string, rustflags?: string }} opts
 * @returns {Promise<{ wasmPath: string, gluePath: string, raw: number, gzip: number }>}
 */
export async function buildWasm({ crate, features, outDir, outName, rustflags }) {
  const cargoArgs = ['build', '-p', crate, '--release', '--target', 'wasm32-unknown-unknown', '--no-default-features'];
  if (features.length > 0) cargoArgs.push('--features', features.join(','));
  const env = { ...process.env };
  if (rustflags) env.RUSTFLAGS = `${process.env.RUSTFLAGS ?? ''} ${rustflags}`.trim();
  run('cargo', cargoArgs, { env, stdio: ['ignore', 'pipe', 'pipe'] });

  // Both builds of one crate write the same file name, so copy each aside before the next build.
  const built = join(root, 'target', 'wasm32-unknown-unknown', 'release', `${crate.replaceAll('-', '_')}.wasm`);
  const asideDir = join(root, 'target', 'wasm-build');
  mkdirSync(asideDir, { recursive: true });
  const aside = join(asideDir, `${outName}.wasm`);
  copyFileSync(built, aside);

  checkWasmBindgenCli();
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  run('wasm-bindgen', [
    aside,
    '--target', 'web',
    '--omit-default-module-path',
    '--out-name', outName,
    '--out-dir', outDir,
  ]);

  const bgWasm = join(outDir, `${outName}_bg.wasm`);
  const wasmPath = join(outDir, `${outName}.wasm`);
  run('pnpm', ['exec', 'wasm-opt', '-Os', ...WASM_OPT_FEATURES, bgWasm, '-o', wasmPath]);
  rmSync(bgWasm);

  const bytes = readFileSync(wasmPath);
  return {
    wasmPath,
    gluePath: join(outDir, `${outName}.js`),
    raw: bytes.length,
    gzip: gzipSync(bytes, { level: 9 }).length,
  };
}

const BUILDS = [
  { pkg: 'canvas', feature: 'canvas' },
  { pkg: 'gpu', feature: 'gpu' },
];

async function main() {
  const sizes = {};
  for (const { pkg, feature } of BUILDS) {
    const r = await buildWasm({
      crate: 'wasmchart-wasm',
      features: pkg === 'canvas' ? [feature, 'pad'] : [feature],
      outDir: join(root, 'packages', pkg, 'wasm'),
      outName: pkg,
    });
    sizes[pkg] = { raw: r.raw, gzip: r.gzip };
  }
  const rows = [['package', 'raw bytes', 'gzip bytes'], ...BUILDS.map(({ pkg }) => [pkg, String(sizes[pkg].raw), String(sizes[pkg].gzip)])];
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  for (const r of rows) console.log(r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd());

  const report = {
    ...sizes,
    rustc: run('rustc', ['--version']).trim(),
    wasmBindgen: lockedWasmBindgenVersion(),
  };
  mkdirSync(join(root, 'reports'), { recursive: true });
  writeFileSync(join(root, 'reports', 'wasm-sizes.json'), JSON.stringify(report, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
