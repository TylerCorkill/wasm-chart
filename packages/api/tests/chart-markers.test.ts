import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

// X4: the build-time trimming scans bundles for the literal `wasmchart:chart:<type>`, so every chart
// module must contain it as a string literal (a template built at run time does not survive minifying).
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'charts');

describe('chart modules', () => {
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
    const type = file.replace(/\.ts$/, '');
    test(`${file} contains the literal 'wasmchart:chart:${type}' and a PURE defineChart call`, () => {
      const text = readFileSync(join(dir, file), 'utf8');
      expect(text).toContain(`'wasmchart:chart:${type}'`);
      expect(text).toMatch(/\/\*#__PURE__\*\/\s*defineChart\(/);
    });
  }
});
