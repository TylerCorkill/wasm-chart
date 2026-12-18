import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { check, headingsOf, names, parseReport, tagsOf } from '../scripts/check-api-coverage.mjs';

const report: string = readFileSync(new URL('../../packages/canvas/etc/canvas.api.md', import.meta.url), 'utf8');

describe('check-api-coverage', () => {
  it('reads the exports and the Chart members of the api report', () => {
    const r = parseReport(report) as { values: string[]; types: string[]; members: string[] };
    expect(r.values).toEqual(expect.arrayContaining(['createChart', 'register', 'ChartSpecError', 'VERSION']));
    expect(r.types).toEqual(expect.arrayContaining(['Chart', 'LineSpec', 'Backend']));
    expect(r.members.sort()).toEqual(['backend', 'destroy', 'on', 'resize', 'setData', 'toSVG', 'update']);
  });

  it('fails closed on an empty report', () => {
    expect(() => parseReport('nothing')).toThrow();
    expect(() => parseReport('```ts\n\n```')).toThrow();
  });

  it('matches whole words, case-sensitively, backticks ignored', () => {
    expect(names('Chart.update', 'update')).toBe(true);
    expect(names('updated', 'update')).toBe(false);
    expect(names('Update', 'update')).toBe(false);
    expect(headingsOf('# `on`\n```\n# not a heading\n```\n## B')).toEqual(['on', 'B']);
  });

  const all = parseReport(report) as { values: string[]; types: string[]; members: string[] };
  const full = () => ({
    report,
    headings: [...all.values, ...all.types, ...all.members],
    exempt: {} as Record<string, string>,
    tagged: new Set<string>([...all.values, ...all.members]),
  });

  it('passes when everything is covered', () => {
    expect(check(full()).problems).toEqual([]);
  });

  it('reports a value export without an example', () => {
    const input = full();
    input.tagged.delete('createChart');
    expect(check(input).problems).toEqual(['createChart: no example tagged "// @docs createChart"']);
  });

  it('reports a Chart member without a heading', () => {
    const input = full();
    input.headings = input.headings.filter((h) => h !== 'toSVG');
    expect(check(input).problems).toEqual(['Chart.toSVG: no heading names it']);
  });

  it('needs only a heading for a type', () => {
    const input = full();
    input.headings = input.headings.filter((h) => h !== 'Backend');
    expect(check(input).problems).toEqual(['Backend: no heading or spec-reference entry names it']);
  });

  it('skips exempt symbols but demands a reason and a real symbol', () => {
    const input = full();
    input.tagged.delete('defineChart');
    input.exempt = { defineChart: 'internal' };
    expect(check(input).problems).toEqual([]);
    input.exempt = { defineChart: ' ' };
    expect(check(input).problems).toEqual(['exemption "defineChart" has no reason']);
    input.exempt = { defineChart: 'x', nope: 'x' };
    expect(check(input).problems).toEqual(['exemption "nope" is not an exported symbol or Chart member']);
  });

  it('reads tags from an example source', () => {
    expect(tagsOf('// @docs a\n// @docs b, c\nexport function mount() {}')).toEqual(['a', 'b', 'c']);
  });
});
