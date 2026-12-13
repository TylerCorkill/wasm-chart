import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, 'test', 'fixtures');

describe('update-baseline.mjs', () => {
  it('rewrites only ciBaselineMs values; entries with no measurement are left untouched with a warning', () => {
    const dir = mkdtempSync(join(tmpdir(), 'budgets-'));
    const budgets = join(dir, 'budgets.json');
    copyFileSync(join(fixtures, 'no-webgpu.budgets.json'), budgets);
    const before = JSON.parse(readFileSync(budgets, 'utf8'));
    const res = spawnSync(process.execPath, [join(here, 'update-baseline.mjs'), '--measurements', join(fixtures, 'no-webgpu.json'), '--budgets', budgets], { encoding: 'utf8' });
    expect(res.status).toBe(0);
    expect(res.stderr).toContain('line-redraw-1m:gpu-webgpu:dpr1');
    expect(res.stderr).toContain('warning');
    const after = JSON.parse(readFileSync(budgets, 'utf8'));
    const measured = JSON.parse(readFileSync(join(fixtures, 'no-webgpu.json'), 'utf8'));
    const expected = structuredClone(before);
    expected.speed['line-first-draw-10k:canvas:dpr1'].ciBaselineMs = measured['line-first-draw-10k:canvas:dpr1'];
    expected.speed['bin-1m:default'].ciBaselineMs = measured['bin-1m:default'];
    expect(after).toEqual(expected);
    expect(after.speed['line-redraw-1m:gpu-webgpu:dpr1']).toEqual(before.speed['line-redraw-1m:gpu-webgpu:dpr1']);
  });

  it('exits 1 on a malformed measurements file and leaves budgets alone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'budgets-'));
    const budgets = join(dir, 'budgets.json');
    copyFileSync(join(fixtures, 'under.budgets.json'), budgets);
    const res = spawnSync(process.execPath, [join(here, 'update-baseline.mjs'), '--measurements', join(fixtures, 'malformed.json'), '--budgets', budgets], { encoding: 'utf8' });
    expect(res.status).toBe(1);
    expect(readFileSync(budgets, 'utf8')).toBe(readFileSync(join(fixtures, 'under.budgets.json'), 'utf8'));
  });
});
