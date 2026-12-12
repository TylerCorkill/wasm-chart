import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listFiles, runCli, snapshot, syntheticTree, tempDir, write } from './helpers';

// Synthetic `.next`-like trees built per test from the release wasm files (no Next.js build).
const isRoot = process.getuid?.() === 0;
const T = 180_000;

describe('arguments and directories', () => {
  it('--help prints the usage and one line per flag on stdout', () => {
    const res = runCli(tempDir(), ['--help']);
    expect(res.status).toBe(0);
    expect(res.stderr).toBe('');
    expect(res.stdout.split('\n')[0]).toBe('Usage: wasmchart trim [dir] [--dry-run] [--verbose] [--strict]');
    for (const flag of ['--dry-run', '--verbose', '--strict', '--help', '--version']) expect(res.stdout).toContain(flag);
  });

  it('--version prints the package version', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { version: string };
    const res = runCli(tempDir(), ['--version']);
    expect(res.stdout).toBe(`${pkg.version}\n`);
    expect(res.status).toBe(0);
  });

  it('a path that is a file exits 1 with `not found`', () => {
    const root = tempDir();
    write(join(root, 'afile'), 'x');
    const res = runCli(root, ['trim', 'afile']);
    expect(res.status).toBe(1);
    expect(res.stderr).toBe('wasmchart: afile not found\n');
    expect(res.stdout).toBe('');
  });

  it('a missing dir exits 1 with `not found` (dir as typed)', () => {
    const res = runCli(tempDir(), ['trim', './missing-dir/']);
    expect(res.status).toBe(1);
    expect(res.stderr).toBe('wasmchart: ./missing-dir/ not found\n');
  });

  it('dir defaults to .next', () => {
    const res = runCli(tempDir(), ['trim']);
    expect(res.status).toBe(1);
    expect(res.stderr).toBe('wasmchart: .next not found\n');
  });

  it.each([
    [['trim', '--bogus']],
    [['trim', 'a', 'b']],
    [['nope']],
    [[]],
  ])('bad arguments %j exit 1 with the usage on stderr', (args) => {
    const res = runCli(tempDir(), args);
    expect(res.status).toBe(1);
    expect(res.stdout).toBe('');
    expect(res.stderr).toContain('Usage: wasmchart trim [dir] [--dry-run] [--verbose] [--strict]');
  });

  it('no wasm found: exit 0, stderr message; --strict exits 1', () => {
    const root = tempDir();
    write(join(root, '.next', 'static', 'chunks', 'a.js'), 'x');
    write(join(root, '.next', 'static', 'media', 'other.wasm'), 'x');
    const res = runCli(root, ['trim', '.next']);
    expect(res.status).toBe(0);
    expect(res.stderr).toBe('wasmchart: no wasm found in .next\n');
    expect(runCli(root, ['trim', '.next', '--strict']).status).toBe(1);
  });
});

describe('trimming a synthetic tree', () => {
  it('trims both wasm files, one summary line each, and a second run prints `nothing to trim` for each', () => {
    const { root, dir } = syntheticTree();
    write(join(dir, 'server', 'chunks', 'ssr', 'x.js'), 'a("/_next/static/media/canvas.aaaaaaaaaaaaa.wasm")');
    const res = runCli(root, ['trim', '.next']);
    expect(res.stderr).toBe('');
    expect(res.status).toBe(0);
    const lines = res.stdout.trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^wasmchart: trimmed canvas\.aaaaaaaaaaaaa\.wasm .*removed histogram_build; rewrote 2 files$/);
    expect(lines[1]).toMatch(/^wasmchart: trimmed gpu\.bbbbbbbbbbbbb\.wasm .*removed histogram_build; rewrote 1 file$/);
    const files = listFiles(dir);
    expect(files.filter((f) => f.endsWith('.wasm'))).toHaveLength(2);
    expect(files.some((f) => f.includes('aaaaaaaaaaaaa'))).toBe(false);

    const before = snapshot(dir);
    const again = runCli(root, ['trim', '.next']);
    expect(again.stdout).toBe('wasmchart: nothing to trim\nwasmchart: nothing to trim\n');
    expect(again.status).toBe(0);
    expect(snapshot(dir)).toBe(before);
  }, T);

  // Turbopack's content hash alphabet is 0-9 a-z `_` `-` (checked in the next-swc binary, 16.5.0).
  it('hashes containing `-` and `_` (also at the ends) are found, renamed and rewritten', () => {
    const canvas = 'canvas.2dqau3g16-b_x.wasm';
    const gpu = 'gpu.-0_a-z9-.wasm';
    const { root, dir } = syntheticTree({ canvas, gpu });
    const res = runCli(root, ['trim', '.next']);
    expect(res.stderr).toBe('');
    expect(res.status).toBe(0);
    const lines = res.stdout.trim().split('\n');
    expect(lines[0]).toMatch(/^wasmchart: trimmed canvas\.2dqau3g16-b_x\.wasm .*removed histogram_build; rewrote 1 file$/);
    expect(lines[1]).toMatch(/^wasmchart: trimmed gpu\.-0_a-z9-\.wasm .*removed histogram_build; rewrote 1 file$/);
    const wasm = listFiles(dir).filter((f) => f.endsWith('.wasm'));
    expect(wasm.map((f) => f.split('/').pop())).toEqual([expect.stringMatching(/^canvas\.[0-9a-f]{8}\.wasm$/), expect.stringMatching(/^gpu\.[0-9a-f]{8}\.wasm$/)]);
    const chunk = readFileSync(join(dir, 'static/chunks/app.js'), 'utf8');
    expect(chunk).not.toContain(canvas);
    expect(chunk).not.toContain(gpu);
    for (const f of wasm) expect(chunk).toContain(f.split('/').pop()!);
    expect(runCli(root, ['trim', '.next']).stdout).toBe('wasmchart: nothing to trim\nwasmchart: nothing to trim\n');
  }, T);

  it('no charts detected: nothing changes and every chart is kept', () => {
    const { root, dir } = syntheticTree({ gpu: '', marker: false });
    const before = snapshot(dir);
    const res = runCli(root, ['trim', '.next', '--strict']);
    expect(res.stdout).toBe('wasmchart: nothing to trim (no charts detected, keeping all)\n');
    expect(res.status).toBe(0);
    expect(snapshot(dir)).toBe(before);
  }, T);

  it('a name without a hash segment gets `-<8hex>` before `.wasm`', () => {
    const { root, dir } = syntheticTree({ canvas: 'canvas.wasm', gpu: '' });
    const res = runCli(root, ['trim', '.next']);
    expect(res.status).toBe(0);
    const wasm = listFiles(dir).filter((f) => f.endsWith('.wasm'));
    expect(wasm).toHaveLength(1);
    expect(wasm[0]).toMatch(/^static\/media\/canvas-[0-9a-f]{8}\.wasm$/);
    expect(readFileSync(join(dir, 'static/chunks/app.js'), 'utf8')).toContain(wasm[0]!.split('/').pop()!);
  }, T);

  it('an existing file at the new name is overwritten', () => {
    const probe = syntheticTree({ gpu: '' });
    expect(runCli(probe.root, ['trim', '.next']).status).toBe(0);
    const newRel = listFiles(probe.dir).find((f) => f.endsWith('.wasm'))!;

    const { root, dir } = syntheticTree({ gpu: '' });
    // A valid, already trimmed wasm at the new name: it is a candidate of its own ("nothing to trim").
    const trimmed = readFileSync(join(probe.dir, newRel));
    write(join(dir, newRel), trimmed);
    const res = runCli(root, ['trim', '.next']);
    expect(res.stderr).toBe('');
    expect(res.status).toBe(0);
    expect(readFileSync(join(dir, newRel)).equals(trimmed)).toBe(true);
    expect(listFiles(dir).filter((f) => f.endsWith('.wasm'))).toEqual([newRel]);
  }, T);

  it('a `.next/cache` directory is neither rewritten nor verified', () => {
    const { root, dir } = syntheticTree({ gpu: '' });
    write(join(dir, 'cache', 'x.js'), '"canvas.aaaaaaaaaaaaa.wasm"');
    const res = runCli(root, ['trim', '.next']);
    expect(res.status).toBe(0);
    expect(readFileSync(join(dir, 'cache', 'x.js'), 'utf8')).toBe('"canvas.aaaaaaaaaaaaa.wasm"');
  }, T);

  it('--dry-run on a synthetic tree changes nothing and reports both files', () => {
    const { root, dir } = syntheticTree();
    const before = snapshot(dir);
    const res = runCli(root, ['trim', '.next', '--dry-run']);
    expect(res.status).toBe(0);
    expect(res.stdout.match(/^wasmchart: would trim /gm)).toHaveLength(4);
    expect(snapshot(dir)).toBe(before);
  }, T);
});

describe.skipIf(isRoot)('failures restore everything (a failure is exit 0, --strict exit 1)', () => {
  it('a referencing file that cannot be rewritten (read-only)', () => {
    const { root, dir } = syntheticTree({ gpu: '' });
    const ro = join(dir, 'server', 'chunks', 'ref.js');
    write(ro, 'a("/_next/static/media/canvas.aaaaaaaaaaaaa.wasm")');
    chmodSync(ro, 0o444);
    const before = snapshot(dir);
    const res = runCli(root, ['trim', '.next']);
    expect(res.status).toBe(0);
    expect(res.stdout).toBe('');
    expect(res.stderr).toMatch(/^wasmchart: trimming skipped: /);
    expect(snapshot(dir)).toBe(before);
    expect(runCli(root, ['trim', '.next', '--strict']).status).toBe(1);
    expect(snapshot(dir)).toBe(before);
  }, T);

  it('two wasm files, the second one`s rewrite fails: both are restored and no summary is printed', () => {
    const { root, dir } = syntheticTree();
    // References only the second wasm (gpu), which is processed after canvas.
    const ro = join(dir, 'server', 'chunks', 'gpu-ref.js');
    write(ro, 'a("/_next/static/media/gpu.bbbbbbbbbbbbb.wasm")');
    chmodSync(ro, 0o444);
    const before = snapshot(dir);
    const res = runCli(root, ['trim', '.next']);
    expect(res.status).toBe(0);
    expect(res.stdout).toBe('');
    expect(res.stderr).toMatch(/^wasmchart: trimming skipped: /);
    expect(snapshot(dir)).toBe(before);
    expect(listFiles(dir).filter((f) => f.endsWith('.wasm'))).toEqual(['static/media/canvas.aaaaaaaaaaaaa.wasm', 'static/media/gpu.bbbbbbbbbbbbb.wasm']);
  }, T);

  it('a file already at the new name is put back on restore', () => {
    const probe = syntheticTree({ gpu: '' });
    expect(runCli(probe.root, ['trim', '.next']).status).toBe(0);
    const newRel = listFiles(probe.dir).find((f) => f.endsWith('.wasm'))!;

    const { root, dir } = syntheticTree({ gpu: '' });
    const planted = readFileSync(join(probe.dir, newRel));
    write(join(dir, newRel), planted);
    const ro = join(dir, 'server', 'chunks', 'ref.js');
    write(ro, 'a("/_next/static/media/canvas.aaaaaaaaaaaaa.wasm")');
    chmodSync(ro, 0o444);
    const before = snapshot(dir);
    expect(runCli(root, ['trim', '.next']).status).toBe(0);
    expect(snapshot(dir)).toBe(before);
    expect(readFileSync(join(dir, newRel)).equals(planted)).toBe(true);
  }, T);

  it('a candidate that is not a wasm module skips the whole run', () => {
    const { root, dir } = syntheticTree();
    writeFileSync(join(dir, 'static', 'media', 'gpu.bbbbbbbbbbbbb.wasm'), 'garbage');
    const before = snapshot(dir);
    const res = runCli(root, ['trim', '.next']);
    expect(res.status).toBe(0);
    expect(res.stderr).toMatch(/^wasmchart: trimming skipped: /);
    expect(snapshot(dir)).toBe(before);
    expect(existsSync(join(dir, 'static', 'media', 'canvas.aaaaaaaaaaaaa.wasm'))).toBe(true);
  }, T);
});
