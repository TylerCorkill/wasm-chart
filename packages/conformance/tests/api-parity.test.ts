// API parity (D2, X7, WART-39): @wasmchart/canvas and @wasmchart/gpu must export the same names
// and declare the same public types. Builds and packs both packages, unpacks the tarballs into a
// temp dir and compares what a user would install: the runtime export names, and a fresh
// api-extractor report of each `dist/index.d.ts` (with the package name made equal). The
// committed `etc/*.api.md` files are checked by `pnpm api:check`, not here.
//
// `WASMCHART_PARITY_SKIP_BUILD=1` reuses the `dist/` already built (a local shortcut).
import { Extractor, ExtractorConfig } from '@microsoft/api-extractor';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const PACKAGES = ['canvas', 'gpu'] as const;

let work: string;
/** `<work>/<pkg>/package`: each tarball unpacked (it has a top-level `package/`). */
const unpacked: Record<string, string> = {};

function run(cmd: string, args: string[], cwd = ROOT): string {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

/** The sorted export names of a package's `dist/index.js` as Node loads it, without `__*` and symbols (X7). */
function exportKeys(pkgDir: string): string[] {
  const url = pathToFileURL(join(pkgDir, 'dist', 'index.js')).href;
  const out = run(
    process.execPath,
    ['--input-type=module', '-e', `const m = await import(${JSON.stringify(url)}); console.log(JSON.stringify(Object.keys(m)));`],
    pkgDir,
  );
  return (JSON.parse(out) as string[]).filter((k) => !k.startsWith('__')).sort();
}

let reportSeq = 0;

/** A fresh api-extractor report for `<pkgDir>/dist/index.d.ts`, written under `work`. */
function apiReport(pkgDir: string): string {
  const dir = join(work, `report-${reportSeq++}`);
  mkdirSync(dir, { recursive: true });
  const configObject = {
    projectFolder: pkgDir,
    mainEntryPointFilePath: join(pkgDir, 'dist', 'index.d.ts'),
    compiler: {
      overrideTsconfig: {
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          lib: ['ES2022', 'DOM', 'DOM.Iterable'],
          strict: true,
          skipLibCheck: true,
        },
      },
    },
    apiReport: { enabled: true, reportFolder: dir, reportTempFolder: join(dir, 'temp'), reportFileName: 'report.api.md' },
    docModel: { enabled: false },
    dtsRollup: { enabled: false },
    tsdocMetadata: { enabled: false },
    messages: {
      extractorMessageReporting: { 'ae-missing-release-tag': { logLevel: 'none' } },
      tsdocMessageReporting: { default: { logLevel: 'none' } },
    },
  };
  const config = ExtractorConfig.prepare({
    configObject: configObject as never,
    configObjectFullPath: join(pkgDir, 'api-extractor.json'),
    packageJsonFullPath: join(pkgDir, 'package.json'),
  });
  const result = Extractor.invoke(config, { localBuild: true, showVerboseMessages: false });
  if (!result.succeeded) throw new Error(`api-extractor failed for ${pkgDir}`);
  return readFileSync(join(dir, 'report.api.md'), 'utf8');
}

interface Comparison {
  keys: { canvas: string[]; gpu: string[]; equal: boolean };
  report: { equal: boolean };
}

/** Compares a canvas-side and a gpu-side unpacked package. */
function compare(canvasDir: string, gpuDir: string): Comparison {
  const canvasKeys = exportKeys(canvasDir);
  const gpuKeys = exportKeys(gpuDir);
  const canvasReport = apiReport(canvasDir).replaceAll('@wasmchart/canvas', '@wasmchart/gpu');
  const gpuReport = apiReport(gpuDir);
  return {
    keys: { canvas: canvasKeys, gpu: gpuKeys, equal: canvasKeys.join('\n') === gpuKeys.join('\n') },
    report: { equal: canvasReport === gpuReport },
  };
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), 'wasmchart-parity-'));
  if (process.env['WASMCHART_PARITY_SKIP_BUILD'] !== '1') run('pnpm', ['build']);
  for (const pkg of PACKAGES) {
    const dest = join(work, pkg);
    mkdirSync(dest, { recursive: true });
    run('pnpm', ['--filter', `@wasmchart/${pkg}`, 'pack', '--pack-destination', dest]);
    const { version } = JSON.parse(readFileSync(join(ROOT, 'packages', pkg, 'package.json'), 'utf8')) as { version: string };
    run('tar', ['-xzf', join(dest, `wasmchart-${pkg}-${version}.tgz`), '-C', dest]);
    unpacked[pkg] = join(dest, 'package');
  }
}, 300_000);

afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

describe('@wasmchart/canvas and @wasmchart/gpu', () => {
  test('export the same names and declare the same public API', () => {
    const result = compare(unpacked['canvas']!, unpacked['gpu']!);
    expect(result.keys.canvas).toEqual(result.keys.gpu);
    expect(result.keys.canvas).toContain('isSupported');
    expect(result.report.equal).toBe(true);
  }, 300_000);

  test('meta-test: an extra export in one package fails both comparisons', () => {
    const tampered = join(work, 'tampered');
    cpSync(unpacked['canvas']!, tampered, { recursive: true });
    appendFileSync(join(tampered, 'dist', 'index.js'), '\nexport const extra = 1;\n');
    appendFileSync(join(tampered, 'dist', 'index.d.ts'), '\nexport declare const extra: number;\n');
    const result = compare(tampered, unpacked['gpu']!);
    expect(result.keys.canvas).toContain('extra');
    expect(result.keys.equal).toBe(false);
    expect(result.report.equal).toBe(false);
  }, 300_000);

  test('the packed @wasmchart/canvas prints W040 synchronously when init gets a gpu option', () => {
    const url = pathToFileURL(join(unpacked['canvas']!, 'dist', 'index.js')).href;
    const script = `
      const lines = [];
      console.warn = (...a) => lines.push(a.join(' '));
      const m = await import(${JSON.stringify(url)});
      const p = m.init({ gpu: {} });
      const sync = [...lines];
      await p.catch(() => undefined);
      console.log(JSON.stringify({ sync, all: lines }));
    `;
    const out = JSON.parse(run(process.execPath, ['--input-type=module', '-e', script], unpacked['canvas']!)) as {
      sync: string[];
      all: string[];
    };
    const w040 = '[wasmchart W040] init({ gpu }) is ignored by @wasmchart/canvas';
    expect(out.sync).toEqual([w040]);
    expect(out.all).toEqual([w040]);
  });
});
