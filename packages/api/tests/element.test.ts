// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// The `Symbol.for('wasmchart.elements')` logic of defineElement (WART-42, X1, D22). Modules are
// loaded fresh per test so `warnPage`'s per-page dedup and warning switch start clean.
const ELEMENTS = Symbol.for('wasmchart.elements');
type Entry = { pkg: string | undefined; warned: boolean };
const entries = () => (globalThis as unknown as Record<symbol, Map<string, Entry>>)[ELEMENTS]!;

const createChart = vi.fn();
let n = 0;
const fresh = () => `wc-test-${++n}`;

async function modules() {
  vi.resetModules();
  const element = await import('../src/element');
  const warn = await import('../src/warn');
  return { ...element, ...warn };
}

describe('defineElementFor', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  test('a free name is defined and recorded', async () => {
    const { defineElementFor } = await modules();
    const name = fresh();
    defineElementFor({ pkg: 'canvas', createChart }, name);
    expect(customElements.get(name)).toBeDefined();
    expect(entries().get(name)).toEqual({ pkg: 'canvas', warned: false });
    expect(document.head.querySelectorAll(`style[data-wasmchart-element="${name}"]`)).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });

  test('the same package twice is silent', async () => {
    const { defineElementFor } = await modules();
    const name = fresh();
    defineElementFor({ pkg: 'canvas', createChart }, name);
    defineElementFor({ pkg: 'canvas', createChart }, name);
    expect(warn).not.toHaveBeenCalled();
    expect(document.head.querySelectorAll(`style[data-wasmchart-element="${name}"]`)).toHaveLength(1);
  });

  test('another package prints one W060', async () => {
    const { defineElementFor } = await modules();
    const name = fresh();
    defineElementFor({ pkg: 'canvas', createChart }, name);
    defineElementFor({ pkg: 'gpu', createChart }, name);
    defineElementFor({ pkg: 'gpu', createChart }, name);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/^\[wasmchart W060\] .* is already defined/);
    expect(entries().get(name)!.warned).toBe(true);
  });

  test('a name defined by a foreign library is recorded and warned about', async () => {
    const { defineElementFor } = await modules();
    const name = fresh();
    customElements.define(name, class extends HTMLElement {});
    defineElementFor({ pkg: 'canvas', createChart }, name);
    expect(entries().get(name)).toEqual({ pkg: undefined, warned: true });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test('with warnings off nothing is printed and `warned` stays false until a print', async () => {
    const { defineElementFor, setWarningsEnabled } = await modules();
    const name = fresh();
    defineElementFor({ pkg: 'canvas', createChart }, name);
    setWarningsEnabled(false);
    defineElementFor({ pkg: 'gpu', createChart }, name);
    expect(warn).not.toHaveBeenCalled();
    expect(entries().get(name)!.warned).toBe(false);
    setWarningsEnabled(true);
    defineElementFor({ pkg: 'gpu', createChart }, name);
    defineElementFor({ pkg: 'gpu', createChart }, name);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(entries().get(name)!.warned).toBe(true);
  });

  test('is a no-op without customElements', async () => {
    const { defineElementFor } = await modules();
    vi.stubGlobal('customElements', undefined);
    try {
      expect(() => defineElementFor({ pkg: 'canvas', createChart }, fresh())).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
