import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import webpack, { type Stats, type WebpackPluginInstance } from 'webpack';
import { describe, expect, it, vi } from 'vitest';
import WasmchartPlugin from '../dist/index.js';
import { assertWasm, build, filesContaining, pluginRoot, readAll, wasmFiles, type BuildResult } from './helpers';

// Binaryen and several production builds per test.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

/** The one wasm file of a build, as `{ name, path }`. */
function theWasm(res: BuildResult): { name: string; path: string } {
  const files = wasmFiles(res.outDir);
  expect(files).toHaveLength(1);
  return { name: files[0]!, path: join(res.outDir, files[0]!) };
}

const baselines = new Map<string, Promise<BuildResult>>();
/** The build without the plugin, shared by the tests that compare against it. */
function baseline(fixture: 'line-only' | 'histogram-only' | 'auto', pkg: 'canvas' | 'gpu', realContentHash?: boolean) {
  const key = `${fixture}/${pkg}/${realContentHash}`;
  if (!baselines.has(key)) baselines.set(key, build({ fixture, pkg, plugin: { enabled: false }, ...(realContentHash === undefined ? {} : { realContentHash }) }));
  return baselines.get(key)!;
}

describe.each(['canvas', 'gpu'] as const)('line-only with the %s package', (pkg) => {
  it.each([undefined, false])('trims the wasm and renames it (realContentHash %s)', async (realContentHash) => {
    const before = theWasm(await baseline('line-only', pkg, realContentHash));
    const res = await build({ fixture: 'line-only', pkg, ...(realContentHash === undefined ? {} : { realContentHash }) });
    expect(res.warnings).toEqual([]);
    const after = theWasm(res);

    expect(after.name).not.toBe(before.name);
    expect(basename(after.name)).toMatch(new RegExp(`^${pkg}-[0-9a-f]{8}\\.wasm$`));
    const check = assertWasm(after.path, ['--present', 'line_build', '--absent', 'histogram_build']);
    expect(check.stderr).toBe('');
    expect(check.status).toBe(0);
    expect(readFileSync(after.path).length).toBeLessThan(readFileSync(join((await baseline('line-only', pkg, realContentHash)).outDir, before.name)).length);

    // No output file but source maps still names the old wasm; the new name is referenced.
    expect(filesContaining(res.outDir, basename(before.name))).toEqual([]);
    expect(filesContaining(res.outDir, basename(after.name))).toContain('main.js');
  });
});

describe('the build the Playwright spec serves', () => {
  it('builds line-only with the canvas package into tests/.out/line-only-canvas', async () => {
    const outDir = join(pluginRoot, 'tests', '.out', 'line-only-canvas');
    rmSync(outDir, { recursive: true, force: true });
    const res = await build({ fixture: 'line-only', pkg: 'canvas', outDir });
    expect(res.warnings).toEqual([]);
    expect(res.files).toContain('index.html');
    expect(wasmFiles(outDir)).toHaveLength(1);
  });
});

describe('other fixtures', () => {
  it('histogram-only ships no line_build', async () => {
    const res = await build({ fixture: 'histogram-only' });
    expect(res.warnings).toEqual([]);
    const check = assertWasm(theWasm(res).path, ['--present', 'histogram_build', '--absent', 'line_build']);
    expect(check.stderr).toBe('');
    expect(check.status).toBe(0);
  });

  it('auto keeps both charts, with the original name and bytes', async () => {
    const before = await baseline('auto', 'canvas');
    const res = await build({ fixture: 'auto' });
    expect(res.warnings).toEqual([]);
    expect(theWasm(res).name).toBe(theWasm(before).name);
    expect(readFileSync(theWasm(res).path).equals(readFileSync(theWasm(before).path))).toBe(true);
    const check = assertWasm(theWasm(res).path, ['--present', 'line_build,histogram_build']);
    expect(check.status).toBe(0);
  });
});

describe('failures', () => {
  it('warns and ships the input unchanged when the wasm is corrupt', async () => {
    let truncated: Buffer | undefined;
    const corrupt: WebpackPluginInstance = {
      apply(compiler) {
        const { Compilation, sources } = compiler.webpack;
        compiler.hooks.thisCompilation.tap('corrupt', (compilation) => {
          compilation.hooks.processAssets.tap({ name: 'corrupt', stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL }, () => {
            for (const asset of compilation.getAssets()) {
              if (!asset.name.endsWith('.wasm')) continue;
              truncated = Buffer.from(asset.source.buffer()).subarray(0, 4000);
              compilation.updateAsset(asset.name, new sources.RawSource(truncated));
            }
          });
        });
      },
    };
    const res = await build({ fixture: 'line-only', extraPlugins: [corrupt] });
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toMatch(/^\[wasmchart\] trimming skipped: /);
    const wasm = theWasm(res);
    expect(truncated).toBeDefined();
    expect(readFileSync(wasm.path).equals(truncated!)).toBe(true);
  });
});

describe('builds the plugin leaves alone', () => {
  const same = async (withPlugin: Parameters<typeof build>[0], without: Parameters<typeof build>[0]) => {
    const a = await build(withPlugin);
    const b = await build(without);
    expect(a.warnings).toEqual([]);
    expect(a.files).toEqual(b.files);
    const [x, y] = [readAll(a.outDir), readAll(b.outDir)];
    for (const [file, bytes] of x) expect(bytes.equals(y.get(file)!), file).toBe(true);
  };

  it('mode: development', () => same({ fixture: 'line-only', mode: 'development' }, { fixture: 'line-only', mode: 'development', plugin: null }));
  it('a compiler named server', () => same({ fixture: 'line-only', name: 'server' }, { fixture: 'line-only', name: 'server', plugin: null }));
  it('enabled: false', () => same({ fixture: 'line-only', plugin: { enabled: false } }, { fixture: 'line-only', plugin: null }));
});

describe('verbose', () => {
  const logOf = (res: BuildResult) => res.stats.toString({ all: false, logging: 'info' });

  it('logs the kept and removed charts', async () => {
    const log = logOf(await build({ fixture: 'line-only', plugin: { verbose: true } }));
    expect(log).toContain('wasmchart');
    expect(log).toMatch(/removed histogram_build/);
    expect(log).toMatch(/gzip \d+ -> \d+ bytes/);
  });

  it('is silent by default', async () => {
    expect(logOf(await build({ fixture: 'line-only' }))).not.toContain('wasmchart');
  });

  it('logs "no wasmchart wasm found" when the app has none', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wasmchart-webpack-empty-'));
    writeFileSync(join(dir, 'index.js'), 'console.log(1);\n');
    const stats = await new Promise<Stats>((resolve, reject) => {
      const compiler = webpack({ mode: 'production', context: dir, entry: './index.js', output: { path: join(dir, 'out') }, plugins: [new WasmchartPlugin({ verbose: true })] });
      compiler.run((err, s) => compiler.close(() => (err ? reject(err) : resolve(s!))));
    });
    expect(stats.hasWarnings()).toBe(false);
    expect(stats.toString({ all: false, logging: 'info' })).toContain('no wasmchart wasm found');
  });
});
