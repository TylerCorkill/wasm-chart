import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** What `trimWasm` returns. */
export interface TrimResult {
  /** The trimmed module, or the very same `Uint8Array` as the input when nothing was removed. */
  wasm: Uint8Array;
  /** The removed `<chart>_build` export names, sorted. */
  removed: string[];
  /** First 8 hex characters of the SHA-256 of `wasm`. */
  hash: string;
  reason?: 'no-charts-detected' | 'nothing-to-remove';
}

/** Every failure of this package. Match it by `err?.name === 'TrimError'`: each consumer bundles its own copy. */
export class TrimError extends Error {
  override name = 'TrimError' as const;
  override cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    if (cause !== undefined) this.cause = cause;
  }
}

/** The same `--enable-*` flags `scripts/build-wasm.mjs` passes to wasm-opt (WART-4). */
const WASM_OPT_FEATURES = [
  '--enable-bulk-memory',
  '--enable-mutable-globals',
  '--enable-nontrapping-float-to-int',
  '--enable-sign-ext',
  '--enable-reference-types',
  '--enable-multivalue',
];

/** A chart's build export, `<type>_build` (X4). */
const CHART_EXPORT = /^([a-z0-9_]+)_build$/;
const NOT_WASM = 'input is not a valid wasm module';

function sha8(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 8);
}

function compile(wasm: Uint8Array): WebAssembly.Module {
  try {
    return new WebAssembly.Module(wasm as BufferSource);
  } catch (err) {
    throw new TrimError(NOT_WASM, err);
  }
}

/** All export names of a wasm module, in module order. Throws `TrimError` for bytes that are not a wasm module. */
export function listExports(wasm: Uint8Array): string[] {
  return WebAssembly.Module.exports(compile(wasm)).map((e) => e.name);
}

/**
 * The chart names used by `sources` (file contents): every `wasmchart:chart:<name>` marker, sorted and
 * unique. Marker text elsewhere is a false positive, which only keeps extra code.
 */
export function findUsedCharts(sources: string[]): string[] {
  const found = new Set<string>();
  for (const source of sources) {
    for (const m of source.matchAll(/wasmchart:chart:([a-z0-9_]+)/g)) found.add(m[1]!);
  }
  return [...found].sort();
}

/** `<base>-<hash>.wasm`, the hash being that of `wasm`. `base` has no extension and is used as given. */
export function hashedFileName(base: string, wasm: Uint8Array): string {
  return `${base}-${sha8(wasm)}.wasm`;
}

/** Runs one Binaryen tool through the consumer's own `binaryen` dependency. */
async function runBinaryen(tool: 'wasm-metadce' | 'wasm-opt', args: string[]): Promise<void> {
  const bin = createRequire(import.meta.url).resolve(`binaryen/bin/${tool}`);
  try {
    await execFileAsync(process.execPath, [bin, ...args], { maxBuffer: 256 * 1024 * 1024 });
  } catch (err) {
    const stderr = (err as { stderr?: unknown }).stderr;
    const message = typeof stderr === 'string' && stderr.trim() !== '' ? stderr.trim() : (err as Error).message;
    throw new TrimError(message, err);
  }
}

/**
 * Removes the `<chart>_build` exports (and the code only they reach) of the charts not in `keepCharts`.
 * Every other export is kept (WART-6): metadce rooted on all of them. Names in `keepCharts` without a
 * `_build` export in the file are ignored. Returns the input unchanged when no chart is kept or none
 * is removed. Safe to call concurrently; the result depends only on the inputs.
 */
export async function trimWasm(opts: { wasm: Uint8Array; keepCharts: string[]; optimize?: boolean }): Promise<TrimResult> {
  const { wasm, optimize = true } = opts;
  const mod = compile(wasm);
  const exports = WebAssembly.Module.exports(mod).map((e) => e.name);
  const charts = exports.filter((n) => CHART_EXPORT.test(n)).map((n) => CHART_EXPORT.exec(n)![1]!);
  const keep = new Set(opts.keepCharts.filter((n) => charts.includes(n)));

  if (keep.size === 0) return { wasm, removed: [], hash: sha8(wasm), reason: 'no-charts-detected' };
  const removed = charts.filter((n) => !keep.has(n)).map((n) => `${n}_build`).sort();
  if (removed.length === 0) return { wasm, removed: [], hash: sha8(wasm), reason: 'nothing-to-remove' };

  // Every export is a root except the removed ones; every import is a root that reaches nothing.
  const gone = new Set(removed);
  const graph = [
    ...exports.map((name) => ({ name: `export:${name}`, export: name, ...(gone.has(name) ? {} : { root: true }) })),
    ...WebAssembly.Module.imports(mod).map((i) => ({
      name: `import:${i.module}.${i.name}`,
      import: [i.module, i.name],
      root: true,
      reaches: [],
    })),
  ];

  let out: Uint8Array;
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), 'wasmchart-trim-'));
    const input = join(dir, 'in.wasm');
    const graphFile = join(dir, 'graph.json');
    const dced = join(dir, 'dce.wasm');
    const final = join(dir, 'out.wasm');
    await writeFile(input, wasm);
    await writeFile(graphFile, JSON.stringify(graph));
    // `-g` keeps the names section of a module that has one (the unstripped measurement build), so
    // `optimize: false` output is comparable with its input; without it metadce drops ~40% of such a file.
    await runBinaryen('wasm-metadce', [...WASM_OPT_FEATURES, '-g', input, '--graph-file', graphFile, '-o', dced]);
    if (optimize) {
      await runBinaryen('wasm-opt', ['-Os', ...WASM_OPT_FEATURES, dced, '-o', final]);
      out = new Uint8Array(await readFile(final));
    } else {
      out = new Uint8Array(await readFile(dced));
    }
  } catch (err) {
    if ((err as { name?: string })?.name === 'TrimError') throw err;
    throw new TrimError((err as Error)?.message ?? String(err), err);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }

  if (!WebAssembly.validate(out as BufferSource)) throw new TrimError('trimmed output is not a valid wasm module');
  return { wasm: out, removed, hash: sha8(out) };
}
