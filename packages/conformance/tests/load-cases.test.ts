import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadCases, toleranceOf } from './load-cases';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cases-'));
  mkdirSync(join(dir, 'cases'));
  writeFileSync(join(dir, 'scene.json'), '{}');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const base = { width: 640, height: 400, dpr: [1, 2], scene: 'scene.json' };
function write(name: string, over: Record<string, unknown> = {}, file = name): void {
  writeFileSync(join(dir, 'cases', `${file}.json`), JSON.stringify({ name, ...base, ...over }));
}
const load = () => loadCases(join(dir, 'cases'), dir);

describe('loadCases', () => {
  it('loads a valid case and the committed ones', () => {
    write('one', { tolerance: { maxDiffRatio: 0.01, why: 'AA differs' } });
    const [c] = load();
    expect(c.name).toBe('one');
    expect(toleranceOf(c, 2)).toEqual({ threshold: 0.1, maxDiffRatio: 0.02 });
    expect(loadCases().map((c) => c.name)).toContain('empty-axes');
  });

  it('rejects a tolerance without why', () => {
    write('one', { tolerance: { maxDiffRatio: 0.01 } });
    expect(() => load()).toThrow(new Error('case "one": tolerance requires a "why" string'));
  });

  it('rejects bad names, dpr, sizes, duplicates and missing scenes', () => {
    write('Bad_Name');
    expect(() => load()).toThrow('case "Bad_Name": name must be kebab-case');
    rmSync(join(dir, 'cases', 'Bad_Name.json'));

    write('a', {}, 'b');
    expect(() => load()).toThrow('case "a": name must equal the file name "b"');
    rmSync(join(dir, 'cases', 'b.json'));

    write('a', { dpr: [] });
    expect(() => load()).toThrow('case "a": dpr must be a non-empty array');
    write('a', { width: 0 });
    expect(() => load()).toThrow('case "a": width must be a positive number');
    write('a', { scene: 'nope.json' });
    expect(() => load()).toThrow('case "a": scene file not found: nope.json');

    write('a');
    mkdirSync(join(dir, 'cases', 'sub'));
    writeFileSync(join(dir, 'cases', 'sub', 'a.json'), JSON.stringify({ name: 'a', ...base }));
    expect(() => load()).toThrow('case "a": duplicate name across cases/**');
  });
});
