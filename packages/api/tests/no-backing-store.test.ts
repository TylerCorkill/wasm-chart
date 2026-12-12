import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

// WART-37: the renderers own the canvas backing store; TS code never sets it.
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : /\.ts$/.test(name) ? [path] : [];
  });
}

describe('canvas backing store', () => {
  test('packages/api/src has no assignment to canvas.width or canvas.height', () => {
    const offenders = sources(join(__dirname, '..', 'src')).filter((file) =>
      /\bcanvas\.(width|height)\s*=(?!=)/.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
