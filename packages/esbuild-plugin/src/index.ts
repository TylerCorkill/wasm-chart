import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { BuildResult, OutputFile, Plugin, PluginBuild } from 'esbuild';
import { findUsedCharts, hashedFileName, trimWasm } from '@wasmchart/trim';

export interface WasmchartOptions {
  /** `false` still copies the untouched wasm under its hashed name, it only skips trimming. Default `true`. */
  enabled?: boolean;
  /** Print one line per wasm file. Default `false`. */
  verbose?: boolean;
}

type Pkg = 'canvas' | 'gpu';

/**
 * `new URL('<anything>canvas.wasm', import.meta.url)` (or `gpu.wasm`), minified or not. Group 2 is the
 * whole string literal's text, group 3 the package name. Only the `canvas.wasm` tail is replaced later.
 */
const REF = /new URL\(\s*(["'`])((?:(?!\1)[^\\\n])*?(canvas|gpu)\.wasm)\1\s*,\s*import\.meta\.url\s*\)/g;
const JS_FILE = /\.(?:js|mjs)$/;

interface JsFile {
  /** Absolute path. */
  path: string;
  text: string;
  /** The packages whose wasm this file references. */
  pkgs: Set<Pkg>;
  /** Whether the text changed and must be written back. */
  changed: boolean;
}

const kb = (n: number): string => `${Math.round(n / 1024)} KB`;
const messageOf = (err: unknown): string => (err as { message?: string } | undefined)?.message ?? String(err);

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(p)));
    else if (entry.isFile()) out.push(p);
  }
  return out;
}

function outputFile(path: string, contents: Uint8Array): OutputFile {
  return {
    path,
    contents,
    hash: '',
    get text() {
      return Buffer.from(contents.buffer, contents.byteOffset, contents.byteLength).toString('utf8');
    },
  };
}

/** The wasm-chart esbuild plugin: trims the wasm of the charts the bundle does not use and copies it to the output. */
export default function wasmchart(options: WasmchartOptions = {}): Plugin {
  const { enabled = true, verbose = false } = options;
  return {
    name: 'wasmchart',
    setup(build: PluginBuild) {
      const initial = build.initialOptions;
      initial.metafile = true;
      if (initial.format !== undefined && initial.format !== 'esm') {
        console.warn('[wasmchart] trimming skipped: format must be "esm"');
        return;
      }
      const cwd = initial.absWorkingDir ?? process.cwd();
      const abs = (p: string): string => (isAbsolute(p) ? p : resolve(cwd, p));

      // esbuild only lets a plugin call `build.resolve` while the build is active, so both wasm files are
      // resolved in `onStart` (through every plugin's `onResolve`) and the outcome is used in `onEnd`.
      let resolved: Record<Pkg, Promise<{ path: string } | { error: string }>>;
      build.onStart(() => {
        const one = async (pkg: Pkg): Promise<{ path: string } | { error: string }> => {
          try {
            const r = await build.resolve(`@wasmchart/${pkg}/${pkg}.wasm`, { resolveDir: cwd, kind: 'url-token' });
            if (r.errors.length > 0) return { error: r.errors.map((e) => e.text).join('; ') };
            return { path: r.path };
          } catch (err) {
            return { error: messageOf(err) };
          }
        };
        resolved = { canvas: one('canvas'), gpu: one('gpu') };
      });

      build.onEnd(async (result: BuildResult) => {
        if (result.errors.length > 0) return;
        const inMemory = initial.write === false && result.outputFiles !== undefined;

        // 1. Every JS output: from `outputFiles` when the build did not write, else from the metafile or
        //    (when the builder hands over neither) from the output directory.
        const files: JsFile[] = [];
        const add = (path: string, text: string): void => {
          files.push({ path, text, pkgs: new Set(), changed: false });
        };
        try {
          if (result.outputFiles !== undefined) {
            for (const f of result.outputFiles) if (JS_FILE.test(f.path)) add(abs(f.path), f.text);
          } else {
            let paths: string[];
            if (result.metafile !== undefined) {
              paths = Object.keys(result.metafile.outputs).map(abs);
            } else if (initial.outdir !== undefined) {
              paths = await walk(abs(initial.outdir));
            } else if (initial.outfile !== undefined) {
              paths = [abs(initial.outfile)];
            } else {
              paths = [];
            }
            for (const p of paths) if (JS_FILE.test(p)) add(p, await readFile(p, 'utf8'));
          }
        } catch (err) {
          console.warn(`[wasmchart] trimming skipped: ${messageOf(err)}`);
          return;
        }

        // 2. The references to canvas.wasm / gpu.wasm.
        const pkgs = new Set<Pkg>();
        for (const f of files) {
          for (const m of f.text.matchAll(REF)) {
            f.pkgs.add(m[3] as Pkg);
            pkgs.add(m[3] as Pkg);
          }
        }
        if (pkgs.size === 0) return;

        // 3. One union of the used charts over every JS output.
        const keepCharts = findUsedCharts(files.map((f) => f.text));
        const written: { path: string; bytes: Uint8Array }[] = [];

        for (const pkg of [...pkgs].sort()) {
          const label = `${pkg}.wasm`;
          let bytes: Uint8Array;
          try {
            const found = await resolved[pkg];
            if ('error' in found) throw new Error(found.error);
            bytes = new Uint8Array(await readFile(found.path));
          } catch (err) {
            console.warn(`[wasmchart] trimming skipped: could not resolve ${label}: ${messageOf(err)}`);
            continue;
          }

          let out = bytes;
          let note: string;
          let line: string | undefined;
          if (!enabled) {
            note = 'enabled: false';
          } else {
            try {
              const trimmed = await trimWasm({ wasm: bytes, keepCharts });
              out = trimmed.wasm;
              note = trimmed.reason === 'no-charts-detected' ? 'no charts detected' : 'nothing to remove';
              if (trimmed.removed.length > 0) {
                line = `[wasmchart] trimmed ${label} ${kb(bytes.length)} → ${kb(out.length)} (gzip ${kb(gzipSync(bytes).length)} → ${kb(gzipSync(out).length)}), removed ${trimmed.removed.join(', ')}`;
              }
            } catch (err) {
              console.warn(`[wasmchart] trimming skipped: ${messageOf(err)}`);
              note = messageOf(err);
            }
          }
          if (verbose) console.log(line ?? `[wasmchart] copied ${label} unchanged (${note})`);

          // 4. Write `<pkg>-<hash>.wasm` beside every JS file that references it, and point them at it.
          const name = hashedFileName(pkg, out);
          const dirs = new Set<string>();
          for (const f of files) {
            if (!f.pkgs.has(pkg)) continue;
            const next = f.text.replace(REF, (whole, _q: string, literal: string, p: string) =>
              p === pkg ? whole.replace(literal, `${literal.slice(0, literal.length - label.length)}${name}`) : whole,
            );
            if (next !== f.text) {
              f.text = next;
              f.changed = true;
            }
            dirs.add(dirname(f.path));
          }
          for (const dir of dirs) written.push({ path: join(dir, name), bytes: out });
        }

        // Output: to disk, or into `outputFiles` for a build that does not write.
        try {
          if (inMemory) {
            const list = result.outputFiles!;
            const put = (file: OutputFile): void => {
              const at = list.findIndex((f) => abs(f.path) === abs(file.path));
              if (at >= 0) list[at] = file;
              else list.push(file);
            };
            for (const f of files) if (f.changed) put(outputFile(f.path, Buffer.from(f.text, 'utf8')));
            for (const w of written) put(outputFile(w.path, w.bytes));
          } else {
            for (const w of written) {
              await mkdir(dirname(w.path), { recursive: true });
              await writeFile(w.path, w.bytes);
            }
            for (const f of files) if (f.changed) await writeFile(f.path, f.text);
          }
        } catch (err) {
          result.errors.push({ id: '', pluginName: 'wasmchart', text: `could not write the wasm: ${messageOf(err)}`, location: null, notes: [], detail: undefined });
        }
      });
    },
  };
}
