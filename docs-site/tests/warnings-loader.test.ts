import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inlineCode, loadWarnings, parseWarnings } from '../warnings.data';

describe('warnings loader', () => {
  it('reads every row of docs/warnings.md, W000 included', () => {
    const rows = loadWarnings();
    expect(rows[0]!.code).toBe('W000');
    expect(rows.length).toBeGreaterThan(8);
    expect(rows.every((r) => /^W\d{3}$/.test(r.code) && r.message !== '')).toBe(true);
  });

  it('fails without the header row, closed', () => {
    expect(() => parseWarnings('| Code | Message |\n| --- | --- |\n| W001 | x |')).toThrow(/header row/);
    expect(() => parseWarnings('no table')).toThrow(/header row/);
  });

  it('fails when the table has no rows or the file is missing', () => {
    expect(() => parseWarnings('| Code | Message | When | Added by |\n| --- | --- | --- | --- |\n')).toThrow(/no rows/);
    expect(() => loadWarnings(join(mkdtempSync(join(tmpdir(), 'docs-')), 'missing.md'))).toThrow(/missing/);
  });

  it('keeps escaped pipes in a cell and escapes HTML', () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-'));
    const file = join(dir, 'w.md');
    writeFileSync(file, '| Code | Message | When | Added by |\n| --- | --- | --- | --- |\n| W001 | `a \\| b` <k> | when | T-1 |\n');
    const [row] = loadWarnings(file);
    expect(row!.message).toBe('`a | b` <k>');
    expect(inlineCode(row!.message)).toBe('<code>a | b</code> &lt;k&gt;');
  });
});
