import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SPEC_DTS, checkComplete, parseDeclarations, render } from '../scripts/gen-spec-reference.mjs';

const dts: string = readFileSync(SPEC_DTS, 'utf8');
const markdown: string = render(dts);

describe('gen-spec-reference', () => {
  it('has a section for every declaration and a row for every property', () => {
    expect(() => checkComplete(dts, markdown)).not.toThrow();
    const decls = parseDeclarations(dts) as { name: string; kind: string; props?: { name: string }[] }[];
    expect(decls.length).toBeGreaterThan(10);
    for (const d of decls) {
      expect(markdown).toContain(`## \`${d.name}\``);
      for (const p of d.props ?? []) expect(markdown).toContain(`| \`${p.name}`);
    }
  });

  it('shows the TSDoc @default of a field and marks the others', () => {
    expect(markdown).toMatch(/\| `theme\?` \| `ThemeName` \| 'light' \|/);
    expect(markdown).toMatch(/\| `title\?` \| `string` \| none \|/);
    expect(markdown).toMatch(/\| `series` \| `SeriesSpec\[\]` \| required \|/);
  });

  it('fails when a field is removed from the output', () => {
    const without = markdown
      .split('\n')
      .filter((l) => !l.startsWith('| `curve?`'))
      .join('\n');
    expect(without).not.toBe(markdown);
    expect(() => checkComplete(dts, without)).toThrow(/LineSpec\.curve/);
  });

  it('fails when a whole section is removed', () => {
    const without = markdown.replace('## `AxisSpec`', '## `Renamed`');
    expect(() => checkComplete(dts, without)).toThrow(/AxisSpec/);
  });
});
