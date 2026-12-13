import { posix } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';

export interface WasmchartPluginOptions {
  /** `false` turns the plugin off: it does nothing and never loads Binaryen. Default `true`. */
  enabled?: boolean;
  /** Log one line per wasm file with what was kept and removed. Default `false`. */
  verbose?: boolean;
}

/** The wasm files this plugin trims, by the base name of the file the bundler read, and their output base name. */
const WASM_FILES: Record<string, 'canvas' | 'gpu'> = { 'canvas.wasm': 'canvas', 'gpu.wasm': 'gpu' };
const JS_FILE = /\.(?:js|mjs|cjs)$/;
const TEXT_ASSET = /\.(?:js|mjs|cjs|html|css|json)$/;

// The slice of the bundle objects (Rollup and Rolldown, Vite 7 and 8) this plugin reads and writes.
interface BundleChunk {
  type: 'chunk';
  fileName: string;
  code: string;
  /** Vite's record of the assets a chunk imports; the manifest is built from it. */
  viteMetadata?: { importedAssets?: Set<string> };
}
interface BundleAsset {
  type: 'asset';
  fileName: string;
  source: string | Uint8Array;
  name?: string;
  originalFileNames?: string[];
}
type BundleItem = BundleChunk | BundleAsset;
type Bundle = Record<string, BundleItem>;

interface Context {
  environment?: { name?: string };
  warn(message: string): void;
  info?(message: string): void;
  emitFile(file: { type: 'asset'; fileName: string; source: Uint8Array }): string;
}

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path;
const toBytes = (source: string | Uint8Array): Uint8Array => (typeof source === 'string' ? new TextEncoder().encode(source) : source);
const kb = (bytes: Uint8Array): number => Math.round(gzipSync(bytes).length / 1024);

/** `canvas` or `gpu` when this asset is one of our wasm files. */
function wasmKind(asset: BundleAsset): 'canvas' | 'gpu' | undefined {
  // `originalFileNames` exists on newer bundlers only; `name` is the fallback.
  const names = Array.isArray(asset.originalFileNames) && asset.originalFileNames.length > 0 ? asset.originalFileNames : [asset.name ?? ''];
  for (const n of names) {
    const kind = WASM_FILES[baseName(n)];
    if (kind) return kind;
  }
  return undefined;
}

/** Replaces `from` with `to` in every text file of the bundle that has it. */
function rewriteReferences(bundle: Bundle, fromFile: string, toFile: string): void {
  const from = posix.basename(fromFile);
  const to = posix.basename(toFile);
  for (const item of Object.values(bundle)) {
    if (item.type === 'chunk') {
      const imported = item.viteMetadata?.importedAssets;
      if (imported instanceof Set && imported.delete(fromFile)) imported.add(toFile);
      if (typeof item.code === 'string' && item.code.includes(from)) item.code = item.code.split(from).join(to);
      continue;
    }
    if (!TEXT_ASSET.test(item.fileName)) continue;
    if (typeof item.source === 'string') {
      if (item.source.includes(from)) item.source = item.source.split(from).join(to);
    } else {
      const text = new TextDecoder().decode(item.source);
      if (text.includes(from)) item.source = new TextEncoder().encode(text.split(from).join(to));
    }
  }
}

/**
 * Removes the charts an app does not use from `canvas.wasm` / `gpu.wasm` in a Vite production build.
 * A chart is used when its marker `wasmchart:chart:<type>` is in a JS chunk of the build.
 */
export default function wasmchart(options: WasmchartPluginOptions = {}): Plugin {
  const { enabled = true, verbose = false } = options;
  if (!enabled) return { name: 'wasmchart', apply: 'build', enforce: 'post' };

  let ssr = false;
  return {
    name: 'wasmchart',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      ssr = Boolean(config.build.ssr);
    },
    async generateBundle(_options, rawBundle) {
      const ctx = this as unknown as Context;
      // Client output only: by environment name when the Environment API exists, else by `build.ssr`.
      if (ctx.environment ? ctx.environment.name !== 'client' : ssr) return;

      const bundle = rawBundle as unknown as Bundle;
      const assets = Object.values(bundle).filter((i): i is BundleAsset => i.type === 'asset');
      const targets = assets.flatMap((asset) => {
        const kind = wasmKind(asset);
        return kind ? [{ asset, kind }] : [];
      });
      if (targets.length === 0) return;

      const say = (message: string) => (ctx.info ? ctx.info(message) : undefined);
      try {
        const trim = await import('@wasmchart/trim');
        const sources = Object.values(bundle)
          .filter((i): i is BundleChunk => i.type === 'chunk' && JS_FILE.test(i.fileName))
          .map((c) => c.code);
        const used = trim.findUsedCharts(sources);

        for (const { asset, kind } of targets) {
          try {
            const input = toBytes(asset.source);
            const label = `${kind}.wasm`;
            const result = await trim.trimWasm({ wasm: input, keepCharts: used });
            if (result.removed.length === 0) {
              if (verbose) {
                const why = result.reason === 'nothing-to-remove' ? 'every chart is used' : 'no charts detected';
                say(`[wasmchart] ${label}: left as is (${why})`);
              }
              continue;
            }
            const oldFile = asset.fileName;
            const newFile = posix.join(posix.dirname(oldFile), trim.hashedFileName(kind, result.wasm));
            if (!bundle[newFile]) ctx.emitFile({ type: 'asset', fileName: newFile, source: result.wasm });
            delete bundle[oldFile];
            rewriteReferences(bundle, oldFile, newFile);
            if (verbose) {
              const removed = result.removed.map((n) => n.replace(/_build$/, ''));
              const kept = trim.listExports(result.wasm).filter((n) => n.endsWith('_build')).map((n) => n.replace(/_build$/, ''));
              say(`[wasmchart] ${label}: kept ${kept.join(', ')}; removed ${removed.join(', ')}; gzip ${kb(input)} KB -> ${kb(result.wasm)} KB`);
            }
          } catch (err) {
            ctx.warn(`[wasmchart] trimming skipped: ${(err as Error)?.message ?? String(err)}`);
          }
        }
      } catch (err) {
        ctx.warn(`[wasmchart] trimming skipped: ${(err as Error)?.message ?? String(err)}`);
      }
    },
  };
}
