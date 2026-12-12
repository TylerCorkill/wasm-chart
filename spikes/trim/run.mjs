#!/usr/bin/env node
// WART-6 spike: build the spike crate, remove `dummy_b_build` with Binaryen's wasm-metadce,
// and check that the unmodified wasm-bindgen glue still works with the trimmed module.
// Run A (all exports rooted except the removed one: the WART-43 rule) decides the exit code;
// Run B (an explicit root list) is printed for comparison only. Then runs browser-check.mjs.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { buildWasm, lockedWasmBindgenVersion } from '../../scripts/build-wasm.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const out = join(here, 'out');
const NAME = 'spike_trim';
const REMOVED = 'dummy_b_build';
const KEPT = 'dummy_a_build';
const SPEC = { n: 3 };

// The same feature flags build-wasm.mjs passes to wasm-opt.
const FEATURES = [
  '--enable-bulk-memory',
  '--enable-mutable-globals',
  '--enable-nontrapping-float-to-int',
  '--enable-sign-ext',
  '--enable-reference-types',
  '--enable-multivalue',
];

function exec(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed:\n${r.stderr}${r.stdout}`);
  return r.stdout.trim();
}

const gz = (bytes) => gzipSync(bytes, { level: 9 }).length;

/** Exports and imports of a wasm file. */
function describe(bytes) {
  const mod = new WebAssembly.Module(bytes);
  return { exports: WebAssembly.Module.exports(mod), imports: WebAssembly.Module.imports(mod) };
}

/** Builds the metadce graph: exports rooted per `isRoot`, every import a root with no edges. */
function graph({ exports, imports }, isRoot) {
  return [
    ...exports.map((e) => ({ name: `export:${e.name}`, export: e.name, ...(isRoot(e.name) ? { root: true } : {}) })),
    ...imports.map((i) => ({ name: `import:${i.module}.${i.name}`, import: [i.module, i.name], root: true, reaches: [] })),
  ];
}

/** Runs metadce then `wasm-opt -Os`; writes `<dir>/spike_trim_bg.wasm` next to a copy of the glue. */
function trim(label, fullPath, gluePath, nodes) {
  const dir = join(out, label);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const graphPath = join(dir, 'graph.json');
  writeFileSync(graphPath, JSON.stringify(nodes, null, 2));
  const dced = join(dir, 'dce.wasm');
  const metadceLog = exec('pnpm', ['exec', 'wasm-metadce', ...FEATURES, fullPath, '--graph-file', graphPath, '-o', dced]);
  const wasmPath = join(dir, `${NAME}_bg.wasm`);
  exec('pnpm', ['exec', 'wasm-opt', '-Os', ...FEATURES, dced, '-o', wasmPath]);
  rmSync(dced);
  copyFileSync(gluePath, join(dir, `${NAME}.js`));
  return { wasmPath, gluePath: join(dir, `${NAME}.js`), metadceLog };
}

/** Loads a glue module fresh (its own module instance) and initialises it with `bytes`. */
async function loadGlue(gluePath, bytes, tag) {
  const glue = await import(`${pathToFileURL(gluePath).href}?${tag}`);
  glue.initSync({ module: bytes });
  return glue;
}

function buildResult(glue, fn, spec = SPEC) {
  const h = new glue.Handle();
  glue[fn](h, spec);
  const r = h.result();
  h.free();
  return r;
}

/** Runs the step-4 checks on one trimmed build; returns { ok, lines, ... }. */
async function verify(label, full, trimmed, expectedA) {
  const lines = [];
  let ok = true;
  const check = (pass, msg) => {
    lines.push(`${pass ? 'PASS' : 'FAIL'} [${label}] ${msg}`);
    if (!pass) ok = false;
  };
  const bytes = readFileSync(trimmed.wasmPath);
  const { exports } = describe(bytes);
  const names = exports.map((e) => e.name);
  check(!names.includes(REMOVED), `${REMOVED} absent from trimmed exports`);
  check(names.includes(KEPT), `${KEPT} present in trimmed exports`);
  const size = { raw: bytes.length, gzip: gz(bytes) };
  check(
    size.gzip < full.gzip,
    `gzip ${size.gzip} B < full ${full.gzip} B (−${full.gzip - size.gzip} B, raw ${size.raw} vs ${full.raw} B)`,
  );
  let resultA;
  let removedError;
  try {
    const glue = await loadGlue(trimmed.gluePath, bytes, label);
    resultA = buildResult(glue, KEPT);
    check(resultA === expectedA, `${KEPT}(${JSON.stringify(SPEC)}) = ${resultA} through the unmodified glue (full build: ${expectedA})`);
    // Error path of a kept export: a JsError crosses the boundary through the externref table.
    try {
      buildResult(glue, KEPT, {});
      check(false, `${KEPT} with a bad spec throws`);
    } catch (err) {
      check(
        err instanceof Error && !(err instanceof TypeError) && /bad spec/.test(err.message),
        `${KEPT} with a bad spec throws its own JsError (got ${err?.constructor?.name}: "${err?.message}")`,
      );
    }
    try {
      buildResult(glue, REMOVED);
      check(false, `calling ${REMOVED} through the glue throws`);
    } catch (err) {
      removedError = `${err?.constructor?.name}: ${err?.message}`;
      check(err instanceof TypeError, `calling ${REMOVED} throws TypeError ("${err?.message}")`);
    }
  } catch (err) {
    check(false, `unmodified glue loads the trimmed module and runs ${KEPT}: ${err?.stack ?? err}`);
  }
  return { ok, lines, names, size, resultA, removedError };
}

async function main() {
  console.log(`node ${process.version}, ${exec('rustc', ['--version'])}, wasm-bindgen ${lockedWasmBindgenVersion()}, ${exec('pnpm', ['exec', 'wasm-opt', '--version'])}`);

  // 1. Build (WART-4 pipeline: cargo → wasm-bindgen → wasm-opt -Os).
  const built = await buildWasm({ crate: 'wasmchart-spike-trim', features: [], outDir: join(out, 'full'), outName: NAME });
  const fullBytes = readFileSync(built.wasmPath);
  const full = { raw: built.raw, gzip: built.gzip };
  console.log(`full: ${full.raw} B raw, ${full.gzip} B gzip`);

  // 2. Exports of the full module.
  const info = describe(fullBytes);
  console.log(`full exports (${info.exports.length}): ${info.exports.map((e) => `${e.name}:${e.kind}`).join(', ')}`);
  console.log(`full imports (${info.imports.length}): ${info.imports.map((i) => `${i.module}.${i.name}`).join(', ')}`);

  const fullGlue = await loadGlue(built.gluePath, fullBytes, 'full');
  const expectedA = buildResult(fullGlue, KEPT);
  const expectedB = buildResult(fullGlue, REMOVED);
  console.log(`full build: ${KEPT} → ${expectedA}, ${REMOVED} → ${expectedB}`);

  // 3. Trim. Run A: root everything except the removed export (WART-43 rule).
  const runA = trim('trimmed', built.wasmPath, built.gluePath, graph(info, (name) => name !== REMOVED));
  // Run B: explicit list, for comparison.
  const handleExports = ['handle_new', 'handle_result', '__wbg_handle_free'];
  const explicit = (name) =>
    name === KEPT || handleExports.includes(name) || name.startsWith('__wbindgen_') || name.startsWith('__wbg_') || name === 'memory';
  const runB = trim('trimmed-explicit', built.wasmPath, built.gluePath, graph(info, explicit));
  const missingB = handleExports.filter((n) => !info.exports.some((e) => e.name === n));
  if (missingB.length) console.log(`note [B]: listed Handle exports not in the module: ${missingB.join(', ')}`);

  // 4. Verify.
  const a = await verify('A', full, runA, expectedA);
  const b = await verify('B', full, runB, expectedA);
  for (const l of a.lines) console.log(l);
  for (const l of b.lines) console.log(`${l}  (Run B: informational, does not affect the exit code)`);
  const onlyA = a.names.filter((n) => !b.names.includes(n));
  const onlyB = b.names.filter((n) => !a.names.includes(n));
  console.log(`A kept ${a.names.length} exports, B kept ${b.names.length}; only in A: [${onlyA.join(', ')}]; only in B: [${onlyB.join(', ')}]`);

  writeFileSync(
    join(out, 'result.json'),
    JSON.stringify({ full, expectedA, expectedB, runA: a, runB: b, fullExports: info.exports, fullImports: info.imports }, null, 2),
  );

  if (!a.ok) {
    console.error('spike:trim: Run A checks failed');
    process.exitCode = 1;
    return;
  }

  // Browser check on Run A's output.
  const { browserCheck } = await import('./browser-check.mjs');
  const browser = await browserCheck(join(out, 'trimmed'), expectedA);
  console.log(`${browser.ok ? 'PASS' : 'FAIL'} [browser] ${browser.message}`);
  if (!browser.ok) {
    process.exitCode = 1;
    return;
  }
  console.log('spike:trim: ok');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack : err);
  process.exitCode = 1;
});
