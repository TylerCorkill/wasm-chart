import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { listExports } from '../src/index';
import { readRelease, root } from './helpers';

vi.setConfig({ testTimeout: 120_000 });

const CLI = join(root, 'packages', 'trim', 'bin', 'assert-exports.mjs');
const dir = mkdtempSync(join(tmpdir(), 'wasmchart-assert-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const wasm = readRelease('canvas');
const file = join(dir, 'canvas.wasm');
writeFileSync(file, wasm);

function run(...args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

describe('assert-exports.mjs', () => {
  test('ok: present and absent names match', () => {
    expect(run(file, '--present', 'line_build,histogram_build', '--absent', 'nope_build')).toEqual({
      status: 0,
      stdout: 'ok\n',
      stderr: '',
    });
    expect(run(file, '--present', 'line_build').stdout).toBe('ok\n');
  });

  test('mismatch: exit 1 with the names on stderr', () => {
    const r = run(file, '--present', 'nope_build', '--absent', 'line_build');
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('missing export nope_build');
    expect(r.stderr).toContain('unexpected export line_build');
  });

  test('no flags: prints the export list and exits 0', () => {
    const r = run(file);
    expect(r.status).toBe(0);
    expect(r.stdout.trim().split('\n')).toEqual(listExports(wasm));
  });

  test('bad file: unreadable or non-wasm exits 1', () => {
    const junk = join(dir, 'junk.wasm');
    writeFileSync(junk, 'not wasm');
    for (const f of [junk, join(dir, 'missing.wasm')]) {
      const r = run(f, '--present', 'line_build');
      expect(r.status).toBe(1);
      expect(r.stdout).toBe('');
      expect(r.stderr).not.toBe('');
    }
  });

  test('unknown flag exits 1', () => {
    const r = run(file, '--present', 'line_build', '--bogus');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('unknown flag --bogus');
  });
});
