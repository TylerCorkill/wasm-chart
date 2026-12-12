// check.mjs against fixtures (WART-52). Every behaviour test passes its own fixture budgets file.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { check } from './check.mjs';
import { readBudgets } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, 'test', 'fixtures');
const rootBudgets = join(here, '..', '..', 'budgets.json');

function run(name, extra = []) {
  const res = spawnSync(
    process.execPath,
    [join(here, 'check.mjs'), '--measurements', join(fixtures, `${name}.json`), '--budgets', join(fixtures, `${name}.budgets.json`), ...extra],
    { encoding: 'utf8' },
  );
  return { code: res.status, out: res.stdout + res.stderr };
}

describe('check.mjs', () => {
  it('passes when every measurement is under its budget', () => {
    const r = run('under');
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('::error::');
  });

  it('fails an over-size measurement, naming the budget and the value', () => {
    const r = run('over-size');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/::error::gpu-wasm-gzip: 2001 B exceeds the budget of 2000 B/);
  });

  it('fails a key slower than 2x its baseline, passes exactly 2x', () => {
    const slow = run('slow');
    expect(slow.code).toBe(1);
    expect(slow.out).toMatch(/::error::bin-1m:default: 63\.00 ms|::error::bin-1m:default: 63 ms/);
    expect(run('exactly-2x').code).toBe(0);
  });

  it('fails a missing measurement', () => {
    const r = run('missing');
    expect(r.code).toBe(1);
    expect(r.out).toContain('bin-1m:default: measurement missing');
  });

  it('skips gpu-webgpu rows with no measurement', () => {
    const r = run('no-webgpu');
    expect(r.code).toBe(0);
    expect(r.out).toContain('skipped (no WebGPU adapter)');
  });

  it('fails a gpu-webgpu measurement whose baseline is null', () => {
    const r = run('webgpu-no-baseline');
    expect(r.code).toBe(1);
    expect(r.out).toContain('baseline not set');
  });

  it('shows a report-only row without enforcing it, measured or not', () => {
    const budgets = readBudgets(join(fixtures, 'under.budgets.json'));
    budgets.speed['line-redraw-1m:gpu-webgpu:dpr1'].reportOnly = 'lost device';
    budgets.speed['line-redraw-1m:gpu-webgpu:dpr1'].ciBaselineMs = null;
    const m = JSON.parse(readFileSync(join(fixtures, 'under.json'), 'utf8'));
    for (const measurements of [m, { ...m, 'line-redraw-1m:gpu-webgpu:dpr1': 9999 }]) {
      const { rows, failed } = check(budgets, measurements);
      expect(failed).toBe(false);
      expect(rows.find((r) => r.key === 'line-redraw-1m:gpu-webgpu:dpr1').message).toContain('skipped: report-only');
    }
  });

  it('checks the trimmed line against full-raw minus 0.9 x histogram-retained', () => {
    const r = run('trimmed-over');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/::error::canvas-wasm-trimmed-line: 4101 B exceeds the budget of 4100 B/);
  });

  it('fails when a trimmed-line input is missing', () => {
    const r = run('trimmed-missing-full-raw');
    expect(r.code).toBe(1);
    expect(r.out).toContain('measurement missing');
  });

  it('fails as malformed when full-raw is below histogram-retained', () => {
    const r = run('trimmed-inverted');
    expect(r.code).toBe(1);
    expect(r.out).toContain('malformed');
  });

  it('fails on a malformed measurements file', () => {
    expect(run('malformed').code).toBe(1);
  });

  it('fails naming a missing file', () => {
    const r = run('under', ['--budgets', join(fixtures, 'nope.json')]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('nope.json');
  });

  it('lists measurements with no budget as ignored without failing', () => {
    const budgets = readBudgets(join(fixtures, 'under.budgets.json'));
    const { rows, failed } = check(budgets, { ...JSON.parse(readFileSync(join(fixtures, 'under.json'), 'utf8')), 'something-else': 1 });
    expect(failed).toBe(false);
    expect(rows.find((r) => r.key === 'something-else')?.message).toBe('ignored');
  });

  it('writes the table to $GITHUB_STEP_SUMMARY', () => {
    const dir = mkdtempSync(join(tmpdir(), 'budgets-'));
    const summary = join(dir, 'summary.md');
    writeFileSync(summary, '');
    spawnSync(process.execPath, [join(here, 'check.mjs'), '--measurements', join(fixtures, 'under.json'), '--budgets', join(fixtures, 'under.budgets.json')], {
      env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
    });
    expect(readFileSync(summary, 'utf8')).toContain('| canvas-wasm-gzip |');
  });
});

describe('numbers come from budgets.json', () => {
  const root = JSON.parse(readFileSync(rootBudgets, 'utf8'));

  it('gpu-wasm-gzip.maxBytes is D11 (1,100 KB) x 1024, rounded up', () => {
    expect(root.size['gpu-wasm-gzip'].maxBytes).toBe(Math.ceil(1100 * 1024));
  });

  it('has exactly the 16 speed keys of X5', () => {
    const keys = Object.keys(root.speed);
    expect(keys).toHaveLength(16);
    expect(keys.filter((k) => k.startsWith('line-first-draw-10k:'))).toHaveLength(6);
    expect(keys.filter((k) => k.startsWith('line-redraw-1m:'))).toHaveLength(4);
    expect(keys.filter((k) => k.startsWith('bin-1m:'))).toHaveLength(6);
    for (const [k, e] of Object.entries(root.speed)) {
      expect(e.targetMs).toBe(k.startsWith('bin-1m:') ? 50 : 16);
    }
  });

  it('no limit is a numeric literal in the scripts or workflows', () => {
    const numbers = new Set();
    for (const e of Object.values(root.size)) for (const v of Object.values(e)) numbers.add(v);
    for (const e of Object.values(root.speed)) for (const v of Object.values(e)) if (typeof v === 'number') numbers.add(v);
    const significant = (n) => String(n).replace('.', '').replace(/^0+/, '').replace(/0+$/, '').length;
    const checked = [...numbers].filter((n) => String(n).includes('.') || significant(n) >= 3).map(String);
    expect(checked).toContain('153600');
    expect(checked).toContain('0.9');

    const files = [
      ...readdirSync(here).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs')).map((f) => join(here, f)),
      ...readdirSync(join(here, '..', '..', '.github', 'workflows')).map((f) => join(here, '..', '..', '.github', 'workflows', f)),
    ];
    for (const file of files) {
      const tokens = readFileSync(file, 'utf8').match(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g) ?? [];
      for (const n of checked) expect(tokens, `${n} appears as a literal in ${file}`).not.toContain(n);
    }
  });

  it('factor and targetMs follow the file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'budgets-'));
    const budgets = JSON.parse(readFileSync(join(fixtures, 'exactly-2x.budgets.json'), 'utf8'));
    budgets.speed['bin-1m:default'].factor = 3;
    budgets.speed['bin-1m:default'].targetMs = 77;
    const file = join(dir, 'budgets.json');
    writeFileSync(file, JSON.stringify(budgets));
    // 90 = 3 x 30: exactly at the new limit, so it passes where factor 2 would fail.
    const meas = join(dir, 'm.json');
    writeFileSync(meas, JSON.stringify({ ...JSON.parse(readFileSync(join(fixtures, 'under.json'), 'utf8')), 'bin-1m:default': 90 }));
    const res = spawnSync(process.execPath, [join(here, 'check.mjs'), '--measurements', meas, '--budgets', file], { encoding: 'utf8' });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('77 ms');
  });

  it('a missing factor is an error, never defaulted', () => {
    const dir = mkdtempSync(join(tmpdir(), 'budgets-'));
    const budgets = JSON.parse(readFileSync(join(fixtures, 'under.budgets.json'), 'utf8'));
    delete budgets.speed['bin-1m:default'].factor;
    const file = join(dir, 'budgets.json');
    writeFileSync(file, JSON.stringify(budgets));
    expect(() => readBudgets(file)).toThrow(/factor/);
    const res = spawnSync(process.execPath, [join(here, 'check.mjs'), '--measurements', join(fixtures, 'under.json'), '--budgets', file], { encoding: 'utf8' });
    expect(res.status).toBe(1);
  });
});
