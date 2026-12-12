#!/usr/bin/env node
// Builds the test wasm (X15): wasmchart-wasm with `<pkg>,fixtures` for canvas and gpu, through the
// same pipeline and wasm-opt settings as the release build, into packages/conformance/wasm/:
//   canvas.test.js + canvas.test.wasm, gpu.test.js + gpu.test.wasm  (git-ignored)
// A test wasm is only ever paired with its own glue; never with a release glue.
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWasm } from './build-wasm.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'packages', 'conformance', 'wasm');
const PACKAGES = ['canvas', 'gpu'];

async function main() {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const pkg of PACKAGES) {
    // One outDir per package: buildWasm recreates its outDir, so they cannot share one.
    const outDir = join(out, pkg);
    const r = await buildWasm({
      crate: 'wasmchart-wasm',
      features: [pkg, 'fixtures'],
      outDir,
      // wasm-bindgen drops everything after a dot in --out-name, so build as `<pkg>_test` and rename below.
      outName: `${pkg}_test`,
    });
    for (const ext of ['js', 'wasm']) copyFileSync(join(outDir, `${pkg}_test.${ext}`), join(out, `${pkg}.test.${ext}`));
    // wasm-bindgen snippets (`js/*.js` imports such as the text measurer) sit next to the glue.
    if (existsSync(join(outDir, 'snippets'))) cpSync(join(outDir, 'snippets'), join(out, 'snippets'), { recursive: true });
    rmSync(outDir, { recursive: true });
    console.log(`${pkg}.test.wasm  ${r.raw} bytes (${r.gzip} gzip)`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
