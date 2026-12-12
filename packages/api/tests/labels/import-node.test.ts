// @vitest-environment node
import { describe, expect, it } from 'vitest';

describe('server-safe import (D10)', () => {
  it('imports the package entry and the label layer without a DOM', async () => {
    expect(typeof document).toBe('undefined');
    await expect(import('../../src/index')).resolves.toBeDefined();
    const mod = await import('../../src/labels/layer');
    expect(typeof mod.LabelLayer).toBe('function');
  });
});
