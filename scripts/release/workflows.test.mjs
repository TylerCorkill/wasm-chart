import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib.mjs';

const dir = join(repoRoot, '.github', 'workflows');
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
const read = (f) => readFileSync(join(dir, f), 'utf8');

describe('workflows never publish for real (D18)', () => {
  it('finds the workflows', () => {
    expect(files).toContain('release.yml');
  });

  it('no workflow mentions the npm token', () => {
    for (const f of files) expect(read(f), f).not.toContain('NPM_TOKEN');
  });

  // docs.yml legitimately needs `id-token: write` for actions/deploy-pages (WART-53).
  it('release.yml has no id-token permission', () => {
    expect(read('release.yml')).not.toContain('id-token');
  });

  it('every publish command is a dry run', () => {
    for (const f of files) {
      for (const line of read(f).split('\n')) {
        if (/pnpm publish|npm publish|changeset publish/.test(line)) expect(line, `${f}: ${line}`).toContain('--dry-run');
      }
    }
  });

  it('the changesets/action publish script is exactly the dry-run script', () => {
    const lines = read('release.yml').split('\n');
    const publish = lines.filter((l) => /^\s*publish(-script)?:/.test(l));
    expect(publish).toHaveLength(1);
    expect(publish[0].replace(/^\s*publish(-script)?:\s*/, '').trim()).toBe('node scripts/release/dry-run.mjs');
  });

  it('release.yml never creates tags or GitHub releases', () => {
    const text = read('release.yml');
    expect(text).toMatch(/create-github-releases:\s*false/);
    expect(text).toMatch(/push-git-tags:\s*false/);
  });
});
