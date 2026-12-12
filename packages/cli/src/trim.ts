import { chmod, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { findUsedCharts, listExports, trimWasm } from '@wasmchart/trim';

export interface TrimOptions {
  /** The directory exactly as typed (used in messages). */
  dir: string;
  dryRun: boolean;
  verbose: boolean;
  strict: boolean;
}

export interface TrimOutcome {
  code: number;
  stdout: string[];
  stderr: string[];
}

/** Text files are rewritten; every other file is only checked (WART-47, Behaviour: Paths). */
const TEXT_EXT = /\.(js|mjs|cjs|json|html|rsc|txt|map)$/;
/** Client chunks scanned for chart markers (WART-55: the client output is `static/`). */
const CLIENT_JS = /\.(js|mjs)$/;
/** Only wasm files of ours are trimmed. */
const OURS = /^(canvas|gpu)/;

class Skip extends Error {}

/** Every regular file under `root` (relative, `/`-separated, sorted), except `cache/`. Symlinks are not followed. */
async function walk(root: string): Promise<string[]> {
  const out: string[] = [];
  async function visit(abs: string, rel: string): Promise<void> {
    for (const entry of await readdir(abs, { withFileTypes: true })) {
      const r = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (rel === '' && entry.name === 'cache' && entry.isDirectory()) continue;
      if (entry.isDirectory()) await visit(join(abs, entry.name), r);
      else if (entry.isFile()) out.push(r);
    }
  }
  await visit(root, '');
  return out.sort();
}

interface Backup {
  /** Old bytes, or null when the file did not exist. */
  data: Buffer | null;
  mode: number;
}

/**
 * The file system the pipeline works on. Real mode writes to disk and keeps an in-memory backup of
 * every file it touches; dry-run mode only records the changes in memory.
 */
class Tree {
  private readonly backups = new Map<string, Backup>();
  /** Dry run: path -> new content, or null for a deleted file. */
  private readonly overlay = new Map<string, Buffer | null>();
  /** Relative paths of the in-scope files as they are now. */
  private readonly present: Set<string>;

  constructor(
    readonly root: string,
    private readonly dryRun: boolean,
    base: string[],
  ) {
    this.present = new Set(base);
  }

  abs(rel: string): string {
    return join(this.root, rel);
  }

  async read(rel: string): Promise<Buffer> {
    const o = this.overlay.get(rel);
    if (o) return o;
    if (o === null) throw new Error(`${rel} was removed`);
    return readFile(this.abs(rel));
  }

  /** In-scope files now. */
  files(): string[] {
    return [...this.present].sort();
  }

  private async remember(rel: string): Promise<void> {
    if (this.backups.has(rel)) return;
    try {
      const [data, st] = await Promise.all([readFile(this.abs(rel)), stat(this.abs(rel))]);
      this.backups.set(rel, { data, mode: st.mode & 0o7777 });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      this.backups.set(rel, { data: null, mode: 0o644 });
    }
  }

  async write(rel: string, data: Buffer): Promise<void> {
    if (this.dryRun) {
      this.overlay.set(rel, data);
    } else {
      await this.remember(rel);
      await writeFile(this.abs(rel), data);
    }
    this.present.add(rel);
  }

  async remove(rel: string): Promise<void> {
    if (this.dryRun) {
      this.overlay.set(rel, null);
    } else {
      await this.remember(rel);
      await unlink(this.abs(rel));
    }
    this.present.delete(rel);
  }

  /** Puts every touched file back. Returns the first error, if any (all files are still tried). */
  async restore(): Promise<Error | undefined> {
    let first: Error | undefined;
    for (const [rel, b] of this.backups) {
      try {
        const file = this.abs(rel);
        if (b.data === null) {
          await unlink(file).catch((err: NodeJS.ErrnoException) => {
            if (err.code !== 'ENOENT') throw err;
          });
          continue;
        }
        const current = await readFile(file).catch(() => null);
        if (current !== null && current.equals(b.data)) continue;
        await writeFile(file, b.data);
        await chmod(file, b.mode);
      } catch (err) {
        first ??= err as Error;
      }
    }
    return first;
  }
}

/** New file name: the hash segment of `<name>.<hash>.wasm` replaced, or `-<hash>` inserted when there is none (WART-55). */
export function renamed(file: string, hash: string): string {
  const stem = file.slice(0, -'.wasm'.length);
  const dot = stem.lastIndexOf('.');
  return dot > 0 ? `${stem.slice(0, dot + 1)}${hash}.wasm` : `${stem}-${hash}.wasm`;
}

const kb = (n: number): string => `${Math.round(n / 1024)} KB`;
const messageOf = (err: unknown): string => {
  const e = err as { message?: string; cause?: unknown } | undefined;
  return e?.message ?? String(err);
};

interface FileResult {
  oldName: string;
  newName: string | null;
  removed: string[];
  oldBytes: number;
  newBytes: number;
  oldGzip: number;
  newGzip: number;
  rewritten: string[];
  newRel: string;
  reason?: 'nothing-to-remove' | 'no-charts-detected';
}

export async function runTrim(opts: TrimOptions): Promise<TrimOutcome> {
  const { dir, dryRun, verbose, strict } = opts;
  const stdout: string[] = [];
  const stderr: string[] = [];
  const finish = (code: number): TrimOutcome => ({ code, stdout, stderr });

  let files: string[];
  try {
    if (!(await stat(dir)).isDirectory()) throw new Error('not a directory');
    files = await walk(dir);
  } catch {
    stderr.push(`wasmchart: ${dir} not found`);
    return finish(1);
  }

  const tree = new Tree(dir, dryRun, files);
  const skipped = (reason: string): TrimOutcome => {
    stderr.push(`wasmchart: trimming skipped: ${reason}`);
    return finish(strict ? 1 : 0);
  };

  const candidates = files.filter((f) => f.endsWith('.wasm') && OURS.test(basename(f)));
  if (candidates.length === 0) {
    stderr.push(`wasmchart: no wasm found in ${dir}`);
    return finish(strict ? 1 : 0);
  }

  try {
    // 1. Discover: every candidate must be readable and have a `*_build` export.
    const inputs: { rel: string; bytes: Buffer }[] = [];
    for (const rel of candidates) {
      const bytes = await readFile(tree.abs(rel));
      let exports: string[];
      try {
        exports = listExports(new Uint8Array(bytes));
      } catch (err) {
        throw new Skip(`cannot read ${rel}: ${messageOf(err)}`);
      }
      if (!exports.some((n) => n.endsWith('_build'))) throw new Skip(`${rel} has no *_build export`);
      inputs.push({ rel, bytes });
    }

    // 2. Used charts: the union over every client chunk.
    const sources: string[] = [];
    for (const rel of files) if (rel.startsWith('static/') && CLIENT_JS.test(rel)) sources.push(await readFile(tree.abs(rel), 'utf8'));
    const keepCharts = findUsedCharts(sources);

    // 3-5. Trim each file, write it under its new name, rewrite the references.
    const results: FileResult[] = [];
    for (const { rel, bytes } of inputs) {
      const oldName = basename(rel);
      const trimmed = await trimWasm({ wasm: new Uint8Array(bytes), keepCharts });
      const newName = renamed(oldName, trimmed.hash);
      const newRel = join(dirname(rel), newName).split('\\').join('/');
      const base: FileResult = {
        oldName,
        newName: null,
        removed: [],
        oldBytes: bytes.length,
        newBytes: bytes.length,
        oldGzip: 0,
        newGzip: 0,
        rewritten: [],
        newRel,
      };
      if (trimmed.reason !== undefined || trimmed.removed.length === 0 || newName === oldName) {
        results.push({ ...base, reason: trimmed.reason === 'no-charts-detected' ? 'no-charts-detected' : 'nothing-to-remove' });
        continue;
      }
      const out = Buffer.from(trimmed.wasm);
      await tree.write(newRel, out);
      await tree.remove(rel);
      const rewritten: string[] = [];
      for (const f of tree.files()) {
        if (!TEXT_EXT.test(f)) continue;
        const before = await tree.read(f);
        const text = before.toString('utf8');
        if (!text.includes(oldName)) continue;
        const after = text.replaceAll(oldName, newName);
        if (after === text) continue;
        await tree.write(f, Buffer.from(after, 'utf8'));
        rewritten.push(f);
      }
      results.push({
        ...base,
        newName,
        removed: trimmed.removed,
        newBytes: out.length,
        oldGzip: gzipSync(bytes).length,
        newGzip: gzipSync(out).length,
        rewritten,
      });
    }

    // 6. Verify: no in-scope file (text or not) still contains an old name.
    const gone = results.filter((r) => r.newName !== null).map((r) => Buffer.from(r.oldName));
    if (gone.length > 0) {
      for (const f of tree.files()) {
        const data = await tree.read(f);
        if (gone.some((name) => data.includes(name))) throw new Skip(`old name still referenced in ${f}`);
      }
    }

    // Success: print after the whole run.
    for (const r of results) {
      if (r.newName === null) {
        stdout.push(r.reason === 'no-charts-detected' ? 'wasmchart: nothing to trim (no charts detected, keeping all)' : 'wasmchart: nothing to trim');
        continue;
      }
      const sizes = `${r.oldName} ${kb(r.oldBytes)} → ${kb(r.newBytes)} (gzip ${kb(r.oldGzip)} → ${kb(r.newGzip)}), removed ${r.removed.join(', ')}`;
      const n = r.rewritten.length;
      const files = `${n} ${n === 1 ? 'file' : 'files'}`;
      if (dryRun) {
        stdout.push(`wasmchart: would trim ${r.oldName} → ${r.newName}`);
        stdout.push(`wasmchart: would trim ${sizes}; would rewrite ${files}`);
        if (verbose) {
          for (const f of r.rewritten) stdout.push(`  would rewrite ${f}`);
          stdout.push(`  would write ${r.newName} ${r.newBytes} B`);
        }
      } else {
        stdout.push(`wasmchart: trimmed ${sizes}; rewrote ${files}`);
        if (verbose) {
          for (const f of r.rewritten) stdout.push(`  rewrote ${f}`);
          stdout.push(`  ${r.oldName} ${r.oldBytes} B → ${r.newName} ${r.newBytes} B`);
        }
      }
    }
    return finish(0);
  } catch (err) {
    const restoreError = await tree.restore();
    if (restoreError) {
      stderr.push(`wasmchart: restore failed: ${messageOf(restoreError)}`);
      return finish(1);
    }
    return skipped(messageOf(err));
  }
}
