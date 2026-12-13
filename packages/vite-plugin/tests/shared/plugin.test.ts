import binaryen from 'binaryen';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { build, createLogger, version, type Plugin } from 'vite';
import { describe, expect, test } from 'vitest';
import wasmchart from '../../dist/index.js';
import {
  assertWasmExports,
  buildFixture,
  distWasm,
  prepareStubs,
  readTree,
  tempDir,
  wasmFiles,
  type Pkg,
} from './helpers';

const PKGS: Pkg[] = ['canvas', 'gpu'];
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

// These tests run once per supported Vite major (the `vite-<major>` workspaces); `version` says which.
describe(`@wasmchart/vite-plugin with vite ${version}`, () => {
  describe.each(PKGS)('%s package', (pkg) => {
    test('line-only ships line_build and no histogram_build', async () => {
      const { tree, outDir, warnings } = await buildFixture('line-only', { pkg });
      const wasm = wasmFiles(tree);
      expect(wasm).toHaveLength(1);
      expect(wasm[0]).toMatch(new RegExp(`^assets/${pkg}-[0-9a-f]{8}\\.wasm$`));
      const res = assertWasmExports(join(outDir, wasm[0]!), ['line_build'], ['histogram_build']);
      expect(res.stderr).toBe('');
      expect(res.status).toBe(0);
      expect(warnings.filter((w) => w.includes('[wasmchart]'))).toEqual([]);
      // Smaller than the input: the histogram code is gone.
      expect(tree.get(wasm[0]!)!.length).toBeLessThan(distWasm(pkg).length);
    });

    test('histogram-only ships histogram_build and no line_build', async () => {
      const { tree, outDir } = await buildFixture('histogram-only', { pkg });
      const wasm = wasmFiles(tree);
      expect(wasm).toHaveLength(1);
      const res = assertWasmExports(join(outDir, wasm[0]!), ['histogram_build'], ['line_build']);
      expect(res.stderr).toBe('');
      expect(res.status).toBe(0);
    });

    test('auto keeps both charts and the original wasm name and bytes', async () => {
      const withPlugin = await buildFixture('auto', { pkg });
      const without = await buildFixture('auto', { pkg, plugin: false });
      const wasm = wasmFiles(withPlugin.tree);
      expect(wasm).toEqual(wasmFiles(without.tree));
      expect(wasm).toHaveLength(1);
      expect(sha(withPlugin.tree.get(wasm[0]!)!)).toBe(sha(distWasm(pkg)));
      const res = assertWasmExports(join(withPlugin.outDir, wasm[0]!), ['line_build', 'histogram_build'], []);
      expect(res.status).toBe(0);
      // Nothing changed at all.
      expect([...withPlugin.tree.keys()].sort()).toEqual([...without.tree.keys()].sort());
    });
  });

  test('no file but source maps names the old wasm; the manifest names the new one', async () => {
    const before = await buildFixture('line-only', { plugin: false });
    const oldFile = wasmFiles(before.tree)[0]!;
    const oldBase = oldFile.split('/').pop()!;

    const after = await buildFixture('line-only', { config: { build: { manifest: true, sourcemap: true } } });
    const newFile = wasmFiles(after.tree)[0]!;
    expect(newFile).not.toBe(oldFile);
    for (const [file, bytes] of after.tree) {
      if (file.endsWith('.map')) continue;
      expect(bytes.includes(oldBase), `${file} still names ${oldBase}`).toBe(false);
    }
    const manifest = after.tree.get('.vite/manifest.json')!.toString('utf8');
    expect(manifest).toContain(newFile);
    // The page and the chunks point at the new file.
    const newBase = newFile.split('/').pop()!;
    const html = after.tree.get('index.html')!.toString('utf8');
    const js = [...after.tree].filter(([f]) => f.endsWith('.js')).map(([, b]) => b.toString('utf8'));
    expect([html, ...js].some((t) => t.includes(newBase))).toBe(true);
  });

  test('a wasm that cannot be trimmed is shipped as is, with a warning', async () => {
    const original = distWasm('canvas');
    const truncated = original.subarray(0, 100);
    const truncate: Plugin = {
      name: 'test-truncate-wasm',
      enforce: 'pre',
      apply: 'build',
      generateBundle(_o, bundle) {
        for (const item of Object.values(bundle)) {
          if (item.type === 'asset' && item.fileName.endsWith('.wasm')) item.source = new Uint8Array(truncated);
        }
      },
    };
    const { tree, warnings } = await buildFixture('line-only', { plugins: [truncate] });
    const wasm = wasmFiles(tree);
    expect(wasm).toHaveLength(1);
    expect(Buffer.compare(tree.get(wasm[0]!)!, truncated)).toBe(0);
    // Either the logger or `onwarn` saw it (the two majors route plugin warnings differently).
    // The bundler prefixes a plugin's own warnings with `[plugin <name>] `.
    expect(warnings.some((w) => /^\[wasmchart\] trimming skipped: /.test(w.replace(/^\[plugin wasmchart\] /, '')))).toBe(true);
  });

  test('enabled: false builds exactly what no plugin builds', async () => {
    const off = await buildFixture('line-only', { plugin: { enabled: false } });
    const none = await buildFixture('line-only', { plugin: false });
    expect([...off.tree.keys()].sort()).toEqual([...none.tree.keys()].sort());
    for (const [file, bytes] of none.tree) expect(Buffer.compare(off.tree.get(file)!, bytes), file).toBe(0);
  });

  test('verbose logs one line per wasm; quiet by default', async () => {
    const loud = await buildFixture('line-only', { plugin: { verbose: true } });
    const lines = loud.infos.filter((l) => l.includes('[wasmchart]'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('kept');
    expect(lines[0]).toContain('removed');
    const quiet = await buildFixture('line-only');
    expect(quiet.infos.filter((l) => l.includes('[wasmchart]'))).toEqual([]);
  });

  test('a build with no wasm is left alone silently', async () => {
    const dir = tempDir('wasmchart-vite-nowasm-');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(dir, 'index.html'), '<script type="module" src="./m.js"></script>');
    writeFileSync(join(dir, 'm.js'), 'console.log("hi")');
    const warnings: string[] = [];
    await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      customLogger: { ...createLogger('silent'), warn: (m) => void warnings.push(m) },
      plugins: [wasmchart({ verbose: true })],
      build: { outDir: join(dir, 'out') },
    });
    expect(warnings).toEqual([]);
    expect(wasmFiles(readTree(join(dir, 'out')))).toEqual([]);
  });

  test('canvas and gpu wasm in one bundle are trimmed independently', async () => {
    const module = (n: number) => {
      const m = binaryen.parseText(
        `(module
           (func $line (result i32) (i32.const ${n}))
           (func $histogram (result i32) (i32.mul (i32.const ${n}) (i32.const 7)))
           (export "line_build" (func $line))
           (export "histogram_build" (func $histogram)))`,
      );
      m.validate();
      const bytes = Uint8Array.from(m.emitBinary());
      m.dispose();
      return bytes;
    };
    const canvasIn = module(1);
    const gpuIn = module(2);
    const dir = prepareStubs({ canvas: canvasIn, gpu: gpuIn });
    const outDir = tempDir();
    await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      resolve: {
        alias: [
          { find: /^@wasmchart\/canvas$/, replacement: join(dir, 'canvas.js') },
          { find: /^@wasmchart\/gpu$/, replacement: join(dir, 'gpu.js') },
        ],
      },
      plugins: [wasmchart()],
      // The test modules are tiny: keep them out of the data-URL inlining.
      build: { outDir, emptyOutDir: true, assetsInlineLimit: 0 },
    });
    const tree = readTree(outDir);
    const wasm = wasmFiles(tree);
    expect(wasm.map((f) => f.split('/').pop()!.replace(/-[0-9a-f]{8}\.wasm$/, '')).sort()).toEqual(['canvas', 'gpu']);
    for (const f of wasm) {
      const res = assertWasmExports(join(outDir, f), ['line_build'], ['histogram_build']);
      expect(res.stderr, f).toBe('');
      expect(res.status, f).toBe(0);
    }
    // The page's JS names the new files, and neither old one.
    const js = [...tree].filter(([f]) => f.endsWith('.js')).map(([, b]) => b.toString('utf8')).join('\n');
    for (const f of wasm) expect(js).toContain(f.split('/').pop()!);
    expect(js).not.toMatch(/(?:canvas|gpu)\.wasm/);
  });
});
