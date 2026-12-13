import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { hashedFileName } from '@wasmchart/trim';
import wasmchart from '../dist/index.js';
import {
  check,
  ESBUILD_VERSIONS,
  esbuildOf,
  freshDir,
  repoRoot,
  run,
  wasmFiles,
  type EsbuildAlias,
  type Pkg,
} from './helpers';

let warn: MockInstance<typeof console.warn>;
let log: MockInstance<typeof console.log>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

const wasmOf = (pkg: Pkg): Buffer => readFileSync(join(repoRoot, 'packages', pkg, 'dist', `${pkg}.wasm`));
const sha8 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex').slice(0, 8);

// 30 s: binaryen on the 2.5 MB gpu wasm is the slow part.
describe.each(ESBUILD_VERSIONS)('%s', (esbuild: EsbuildAlias) => {
  describe.each(['canvas', 'gpu'] as const)('line-only with %s', (pkg) => {
    it('ships exactly one trimmed wasm with line_build and without histogram_build', async () => {
      const { outdir, files } = await run({ esbuild, fixture: 'line-only', pkg });
      const wasm = wasmFiles(files, pkg);
      expect(wasm, `files: ${files.join(', ')}`).toHaveLength(1);
      expect(files.filter((f) => f.endsWith('.wasm'))).toEqual(wasm);
      const res = check(join(outdir, wasm[0]!), ['--present', 'line_build', '--absent', 'histogram_build']);
      expect(res.stderr).toBe('');
      expect(res.status).toBe(0);
      // The bundle points at the shipped file and keeps its directory prefix.
      const js = readFileSync(join(outdir, 'main.js'), 'utf8');
      expect(js).toContain(`new URL("./${wasm[0]}", import.meta.url)`);
      expect(js).not.toContain(`./${pkg}.wasm`);
      expect(warn).not.toHaveBeenCalled();
    }, 60_000);
  });

  it('histogram-only ships no line_build', async () => {
    const { outdir, files } = await run({ esbuild, fixture: 'histogram-only' });
    const wasm = wasmFiles(files, 'canvas');
    expect(wasm).toHaveLength(1);
    const res = check(join(outdir, wasm[0]!), ['--present', 'histogram_build', '--absent', 'line_build']);
    expect(res.stderr).toBe('');
    expect(res.status).toBe(0);
  }, 60_000);

  it('auto keeps both charts', async () => {
    const { outdir, files } = await run({ esbuild, fixture: 'auto' });
    const wasm = wasmFiles(files, 'canvas');
    expect(wasm).toHaveLength(1);
    const res = check(join(outdir, wasm[0]!), ['--present', 'line_build,histogram_build']);
    expect(res.stderr).toBe('');
    expect(res.status).toBe(0);
    // Nothing removed: the wasm is the package's own, copied under its hashed name.
    expect(wasm[0]).toBe(hashedFileName('canvas', wasmOf('canvas')));
  }, 60_000);

  it('minified output is rewritten too', async () => {
    const { outdir, files } = await run({ esbuild, fixture: 'line-only', extra: { minify: true } });
    const wasm = wasmFiles(files, 'canvas');
    expect(wasm).toHaveLength(1);
    expect(readFileSync(join(outdir, 'main.js'), 'utf8')).toContain(`"./${wasm[0]}",import.meta.url)`);
  }, 60_000);

  it('write: false gives the same file names and bytes as write: true', async () => {
    const written = await run({ esbuild, fixture: 'line-only', write: true });
    const memory = await run({ esbuild, fixture: 'line-only', write: false });
    const outputs = memory.result.outputFiles ?? [];
    const byName = new Map(outputs.map((f) => [f.path.split('/').pop()!, Buffer.from(f.contents)]));
    expect([...byName.keys()].sort()).toEqual(written.files);
    for (const name of written.files) {
      expect(byName.get(name)!.equals(readFileSync(join(written.outdir, name))), name).toBe(true);
    }
    // Nothing was written to the out directory.
    expect(readdirSync(memory.outdir)).toEqual([]);
  }, 60_000);

  it('a non-esm format warns once, leaves the JS untouched and the build passes', async () => {
    const trimmed = await run({ esbuild, fixture: 'line-only', extra: { format: 'iife' } });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('[wasmchart] trimming skipped: format must be "esm"');
    expect(trimmed.result.errors).toEqual([]);
    const plain = await run({ esbuild, fixture: 'line-only', withoutPlugin: true, extra: { format: 'iife' } });
    expect(trimmed.files).toEqual(plain.files);
    expect(readFileSync(join(trimmed.outdir, 'main.js'), 'utf8')).toBe(readFileSync(join(plain.outdir, 'main.js'), 'utf8'));
  }, 60_000);

  it('an unresolvable wasm warns, leaves the JS untouched and the build passes', async () => {
    const dir = freshDir('wasmchart-esbuild-empty-');
    const build = async (withPlugin: boolean) => {
      const esb = await esbuildOf(esbuild);
      const outdir = freshDir();
      const result = await esb.build({
        stdin: { contents: "export const u = new URL('./canvas.wasm', import.meta.url);", resolveDir: dir },
        absWorkingDir: dir,
        bundle: true,
        format: 'esm',
        outfile: join(outdir, 'out.js'),
        logLevel: 'silent',
        plugins: withPlugin ? [wasmchart()] : [],
      });
      return { outdir, result };
    };
    const trimmed = await build(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/^\[wasmchart\] trimming skipped: could not resolve canvas\.wasm: /);
    expect(trimmed.result.errors).toEqual([]);
    const plain = await build(false);
    expect(readdirSync(trimmed.outdir)).toEqual(['out.js']);
    expect(readFileSync(join(trimmed.outdir, 'out.js'), 'utf8')).toBe(readFileSync(join(plain.outdir, 'out.js'), 'utf8'));
  });

  it('no wasm reference: nothing is done and nothing is printed, even with verbose', async () => {
    const esb = await esbuildOf(esbuild);
    const dir = freshDir('wasmchart-esbuild-empty-');
    const outdir = freshDir();
    const result = await esb.build({
      stdin: { contents: 'export const x = 1;', resolveDir: dir },
      absWorkingDir: dir,
      bundle: true,
      format: 'esm',
      outdir,
      logLevel: 'silent',
      plugins: [wasmchart({ verbose: true })],
    });
    expect(result.errors).toEqual([]);
    expect(readdirSync(outdir)).toEqual(['stdin.js']);
    expect(warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('a corrupt wasm warns, ships the corrupt bytes under their hashed name and the build passes', async () => {
    const corruptDir = freshDir('wasmchart-esbuild-corrupt-');
    const corrupt = join(corruptDir, 'canvas.wasm');
    writeFileSync(corrupt, wasmOf('canvas').subarray(0, 64));
    // A test-only plugin listed before ours: it redirects the resolution of canvas.wasm.
    const redirect = {
      name: 'redirect-canvas-wasm',
      setup(b: import('esbuild').PluginBuild) {
        b.onResolve({ filter: /^@wasmchart\/canvas\/canvas\.wasm$/ }, () => ({ path: corrupt }));
      },
    };
    const { outdir, files, result } = await run({ esbuild, fixture: 'line-only', before: [redirect] });
    expect(result.errors).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/^\[wasmchart\] trimming skipped: /);
    const wasm = wasmFiles(files, 'canvas');
    expect(wasm).toHaveLength(1);
    const shipped = readFileSync(join(outdir, wasm[0]!));
    expect(shipped.equals(readFileSync(corrupt))).toBe(true);
    expect(wasm[0]).toBe(`canvas-${sha8(shipped)}.wasm`);
  }, 60_000);

  it('enabled: false copies the untouched wasm under the hash of its bytes', async () => {
    const { outdir, files } = await run({ esbuild, fixture: 'line-only', plugin: { enabled: false } });
    const wasm = wasmFiles(files, 'canvas');
    expect(wasm).toEqual([hashedFileName('canvas', wasmOf('canvas'))]);
    expect(readFileSync(join(outdir, wasm[0]!)).equals(wasmOf('canvas'))).toBe(true);
    expect(readFileSync(join(outdir, 'main.js'), 'utf8')).toContain(wasm[0]!);
    expect(warn).not.toHaveBeenCalled();
  }, 60_000);

  it('verbose prints one line per wasm', async () => {
    await run({ esbuild, fixture: 'line-only', plugin: { verbose: true } });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toMatch(
      /^\[wasmchart\] trimmed canvas\.wasm \d+ KB → \d+ KB \(gzip \d+ KB → \d+ KB\), removed histogram_build$/,
    );
  }, 60_000);
});
