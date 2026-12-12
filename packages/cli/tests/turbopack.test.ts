import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { assertExports, cliRoot, copyToTemp, listFiles, preparedDir, runCli, snapshot } from './helpers';

// The shared, read-only build (WART-47): `next build --turbopack` on a temp copy of the fixture, then
// `wasmchart trim .next`. The Playwright webServer calls the same script, so whichever starts first builds.
// Tests that mutate a tree copy `.next-before` (the build before the trim) or `.next` to their own temp dir.
interface Prepared {
  before: string[];
  after: string[];
}
let prepared: Prepared;

beforeAll(() => {
  const res = spawnSync(process.execPath, [join(cliRoot, 'tests', 'prepare-turbopack.mjs')], { stdio: 'inherit' });
  if (res.status !== 0) throw new Error('prepare-turbopack.mjs failed');
  prepared = JSON.parse(readFileSync(join(preparedDir, 'prepared.json'), 'utf8')) as Prepared;
}, 600_000);

const TEXT = /\.(js|mjs|cjs|json|html|rsc|txt|map)$/;

describe('wasmchart trim on a Turbopack build', () => {
  it('leaves one renamed wasm with line_build and without histogram_build', () => {
    expect(prepared.before).toHaveLength(1);
    expect(prepared.after).toHaveLength(1);
    expect(prepared.after[0]).not.toBe(prepared.before[0]);
    const res = spawnSync(
      process.execPath,
      [assertExports, join(preparedDir, '.next', prepared.after[0]!), '--present', 'line_build', '--absent', 'histogram_build'],
      { encoding: 'utf8' },
    );
    expect(res.stderr).toBe('');
    expect(res.stdout.trim()).toBe('ok');
    expect(res.status).toBe(0);
  });

  it('leaves no in-scope file that contains the old name, and the new name is referenced', () => {
    const oldName = prepared.before[0]!.split('/').pop()!;
    const newName = prepared.after[0]!.split('/').pop()!;
    const dir = join(preparedDir, '.next');
    const withOld: string[] = [];
    const withNew: string[] = [];
    for (const f of listFiles(dir)) {
      if (f.startsWith('cache/')) continue;
      const data = readFileSync(join(dir, f));
      if (data.includes(oldName)) withOld.push(f);
      if (TEXT.test(f) && data.includes(newName)) withNew.push(f);
    }
    expect(withOld).toEqual([]);
    expect(withNew.length).toBeGreaterThan(0);
  });

  it('trims the untrimmed build: summary line, --verbose lines, and a second run changes nothing', () => {
    const root = copyToTemp(join(preparedDir, '.next-before'));
    const first = runCli(root, ['trim', '.next', '--verbose']);
    expect(first.stderr).toBe('');
    expect(first.status).toBe(0);
    const lines = first.stdout.trim().split('\n');
    expect(lines[0]).toMatch(/^wasmchart: trimmed canvas\.[0-9a-z_-]+\.wasm \d+ KB → \d+ KB \(gzip \d+ KB → \d+ KB\), removed histogram_build; rewrote 2 files$/);
    expect(lines.filter((l) => l.startsWith('  rewrote '))).toHaveLength(2);
    expect(lines.at(-1)).toMatch(/^  canvas\.[0-9a-z_-]+\.wasm \d+ B → canvas\.[0-9a-f]{8}\.wasm \d+ B$/);

    const before = snapshot(join(root, '.next'));
    const second = runCli(root, ['trim', '.next']);
    expect(second.stdout).toBe('wasmchart: nothing to trim\n');
    expect(second.stderr).toBe('');
    expect(second.status).toBe(0);
    expect(snapshot(join(root, '.next'))).toBe(before);
  }, 120_000);

  it('--dry-run changes no file', () => {
    const root = copyToTemp(join(preparedDir, '.next-before'));
    const before = snapshot(join(root, '.next'));
    const res = runCli(root, ['trim', '.next', '--dry-run', '--verbose']);
    expect(res.status).toBe(0);
    const lines = res.stdout.trim().split('\n');
    expect(lines[0]).toMatch(/^wasmchart: would trim canvas\.[0-9a-z_-]+\.wasm → canvas\.[0-9a-f]{8}\.wasm$/);
    expect(lines[1]).toMatch(/removed histogram_build; would rewrite 2 files$/);
    expect(lines.filter((l) => l.startsWith('  would rewrite '))).toHaveLength(2);
    expect(lines.at(-1)).toMatch(/^  would write canvas\.[0-9a-f]{8}\.wasm \d+ B$/);
    expect(snapshot(join(root, '.next'))).toBe(before);
  }, 120_000);

  it('a corrupt wasm is skipped with the files untouched (exit 0, --strict exit 1)', () => {
    const root = copyToTemp(join(preparedDir, '.next-before'));
    const wasm = join(root, '.next', prepared.before[0]!);
    // Same name, not a wasm module.
    writeFileSync(wasm, 'not a wasm module');
    const before = snapshot(join(root, '.next'));
    const res = runCli(root, ['trim', '.next']);
    expect(res.status).toBe(0);
    expect(res.stdout).toBe('');
    expect(res.stderr).toMatch(/^wasmchart: trimming skipped: /);
    expect(snapshot(join(root, '.next'))).toBe(before);
    const strict = runCli(root, ['trim', '.next', '--strict']);
    expect(strict.status).toBe(1);
    expect(strict.stderr).toMatch(/^wasmchart: trimming skipped: /);
    expect(snapshot(join(root, '.next'))).toBe(before);
  }, 120_000);
});
