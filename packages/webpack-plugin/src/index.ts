import { posix } from 'node:path';
import { gzipSync } from 'node:zlib';
import { findUsedCharts, hashedFileName, trimWasm } from '@wasmchart/trim';
import type { Compilation, Compiler } from 'webpack';

export interface WasmchartPluginOptions {
  /** `false` makes the plugin do nothing. Default `true`. */
  enabled?: boolean;
  /** Log the kept and removed charts and the gzipped sizes through the webpack logger `wasmchart`. Default `false`. */
  verbose?: boolean;
}

const PLUGIN = 'WasmchartPlugin';
/**
 * `info.sourceFilename` of the wasm in an installed package, then in a workspace package (symlinks resolved).
 * webpack makes `sourceFilename` relative to the config's `context`, so a workspace path can be
 * `../../canvas/dist/canvas.wasm` with no `packages/` in it (the ticket's `packages/<pkg>/dist/<pkg>.wasm` is the
 * special case where the context is the repo root): the workspace pattern is `<pkg>/dist/<pkg>.wasm` after a `/`.
 */
const INSTALLED = /@wasmchart\/(canvas|gpu)\/dist\/\1\.wasm$/;
const WORKSPACE = /(^|\/)(canvas|gpu)\/dist\/\2\.wasm$/;
/** Assets that may name the wasm file and are rewritten after a rename. */
const REWRITE = /\.(js|mjs|html|css|json)$/;
const SCAN = /\.(js|mjs|cjs)$/;

interface Plan {
  oldName: string;
  newName: string;
  bytes: Uint8Array;
  removed: string[];
}

/** `'canvas' | 'gpu'` when the asset is a wasmchart wasm file, from its `sourceFilename`. */
function packageOf(sourceFilename: unknown): 'canvas' | 'gpu' | undefined {
  if (typeof sourceFilename !== 'string') return undefined;
  const file = sourceFilename.replaceAll('\\', '/');
  const m = INSTALLED.exec(file) ?? WORKSPACE.exec(file);
  if (!m) return undefined;
  return (m[1] === 'canvas' || m[1] === 'gpu' ? m[1] : m[2]) as 'canvas' | 'gpu';
}

/** Compilations the plugin works on: production, not a server compiler, a web-like target (WART-45, Behaviour). */
function eligible(compiler: Compiler): boolean {
  const { options } = compiler;
  if (options.mode !== 'production') return false;
  if (compiler.name === 'server' || compiler.name === 'edge-server') return false;
  const target = options.target;
  const targets = Array.isArray(target) ? target : typeof target === 'string' ? [target] : [];
  return !targets.some((t) => typeof t === 'string' && (t.includes('node') || t.includes('electron-main')));
}

/**
 * Removes the charts an app does not use from the `canvas.wasm` / `gpu.wasm` of a webpack 5 production
 * build. The trimmed wasm gets a new name (`canvas-<hash>.wasm`) and every reference is rewritten.
 */
class WasmchartPlugin {
  private readonly enabled: boolean;
  private readonly verbose: boolean;

  constructor(options: WasmchartPluginOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.verbose = options.verbose ?? false;
  }

  apply(compiler: Compiler): void {
    if (!this.enabled) return;
    compiler.hooks.thisCompilation.tap(PLUGIN, (compilation) => {
      if (!eligible(compiler)) return;
      const { Compilation: C, WebpackError } = compiler.webpack;
      compilation.hooks.processAssets.tapPromise(
        { name: PLUGIN, stage: C.PROCESS_ASSETS_STAGE_OPTIMIZE_SIZE + 1 },
        async () => {
          const log = compilation.getLogger('wasmchart');
          try {
            await this.trim(compiler, compilation, (msg) => {
              if (this.verbose) log.info(msg);
            });
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            compilation.warnings.push(new WebpackError(`[wasmchart] trimming skipped: ${message}`));
          }
        },
      );
    });
  }

  private async trim(compiler: Compiler, compilation: Compilation, info: (msg: string) => void): Promise<void> {
    const { RawSource, ReplaceSource } = compiler.webpack.sources;
    const assets = compilation.getAssets();
    const wasmAssets = assets.filter((a) => packageOf(a.info.sourceFilename) !== undefined);
    if (wasmAssets.length === 0) {
      info('no wasmchart wasm found');
      return;
    }

    const used = findUsedCharts(
      assets.filter((a) => SCAN.test(a.name)).map((a) => a.source.source().toString()),
    );

    // Work out every change first, then apply: an exception leaves the assets untouched.
    const plans: Plan[] = [];
    for (const asset of wasmAssets) {
      const pkg = packageOf(asset.info.sourceFilename)!;
      const input = new Uint8Array(asset.source.buffer());
      const result = await trimWasm({ wasm: input, keepCharts: used });
      if (result.removed.length === 0) {
        info(`${asset.name}: nothing removed (${result.reason ?? 'no change'}); used charts: ${used.join(', ') || 'none'}`);
        continue;
      }
      const dir = posix.dirname(asset.name);
      const newName = posix.join(dir, hashedFileName(pkg, result.wasm));
      const gz = (b: Uint8Array) => gzipSync(b, { level: 9 }).length;
      info(
        `${asset.name}: kept ${used.filter((n) => !result.removed.includes(`${n}_build`)).join(', ')}; removed ${result.removed.join(', ')}; ` +
          `gzip ${gz(input)} -> ${gz(result.wasm)} bytes; renamed to ${newName}`,
      );
      plans.push({ oldName: asset.name, newName, bytes: result.wasm, removed: result.removed });
    }
    if (plans.length === 0) return;

    const taken = new Set<string>();
    for (const plan of plans) {
      if (taken.has(plan.newName)) compilation.deleteAsset(plan.oldName);
      else {
        taken.add(plan.newName);
        compilation.renameAsset(plan.oldName, plan.newName);
        compilation.updateAsset(plan.newName, new RawSource(Buffer.from(plan.bytes)));
      }
    }

    // Rewrite the references: the old base name becomes the new one.
    for (const asset of compilation.getAssets()) {
      if (!REWRITE.test(asset.name)) continue;
      const text = asset.source.source().toString();
      let out: InstanceType<typeof ReplaceSource> | undefined;
      for (const plan of plans) {
        const from = posix.basename(plan.oldName);
        const to = posix.basename(plan.newName);
        for (let at = text.indexOf(from); at !== -1; at = text.indexOf(from, at + from.length)) {
          out ??= new ReplaceSource(asset.source);
          out.replace(at, at + from.length - 1, to);
        }
      }
      if (out) compilation.updateAsset(asset.name, out);
    }
  }
}

export default WasmchartPlugin;
