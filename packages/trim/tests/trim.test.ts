import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { TrimError, hashedFileName, listExports, trimWasm } from '../src/index';
import { readRelease } from './helpers';

vi.setConfig({ testTimeout: 120_000 });

const tmpDirs = () => readdirSync(tmpdir()).filter((n) => n.startsWith('wasmchart-trim-'));

for (const pkg of ['canvas', 'gpu'] as const) {
  describe(`${pkg}.wasm`, () => {
    let wasm: Uint8Array;
    beforeAll(() => {
      wasm = readRelease(pkg);
    });

    test('keeping line removes histogram_build, keeps line_build and every other export, and validates', async () => {
      const before = listExports(wasm);
      const res = await trimWasm({ wasm, keepCharts: ['line'] });
      const after = listExports(res.wasm);
      expect(after).not.toContain('histogram_build');
      expect(after).toContain('line_build');
      expect(res.removed).toContain('histogram_build');
      expect(res.removed).toEqual([...res.removed].sort());
      expect(after).toEqual(before.filter((n) => !res.removed.includes(n)));
      expect(WebAssembly.validate(res.wasm as BufferSource)).toBe(true);
      expect(res.reason).toBeUndefined();
      expect(res.wasm.length).toBeLessThan(wasm.length);
      expect(res.hash).toMatch(/^[0-9a-f]{8}$/);
    });
  });
}

describe('trimWasm', () => {
  let wasm: Uint8Array;
  beforeAll(() => {
    wasm = readRelease('canvas');
  });

  test('trimming twice gives identical bytes and hash', async () => {
    const a = await trimWasm({ wasm, keepCharts: ['line'] });
    const b = await trimWasm({ wasm, keepCharts: ['line'] });
    expect(Buffer.from(a.wasm).equals(Buffer.from(b.wasm))).toBe(true);
    expect(a.hash).toBe(b.hash);
  });

  test('keepCharts: [] returns the input unchanged with no-charts-detected', async () => {
    const res = await trimWasm({ wasm, keepCharts: [] });
    expect(res.wasm).toBe(wasm);
    expect(res.removed).toEqual([]);
    expect(res.reason).toBe('no-charts-detected');
  });

  test('keepCharts: ["nope"] returns the input unchanged with no-charts-detected', async () => {
    const res = await trimWasm({ wasm, keepCharts: ['nope'] });
    expect(res.wasm).toBe(wasm);
    expect(res.reason).toBe('no-charts-detected');
  });

  test('every chart kept returns the input unchanged with nothing-to-remove', async () => {
    const charts = listExports(wasm)
      .filter((n) => n.endsWith('_build'))
      .map((n) => n.slice(0, -'_build'.length));
    const res = await trimWasm({ wasm, keepCharts: [...charts, ...charts] });
    expect(res.wasm).toBe(wasm);
    expect(res.removed).toEqual([]);
    expect(res.reason).toBe('nothing-to-remove');
    expect(res.hash).toBe(hashedFileName('x', wasm).slice('x-'.length, 'x-'.length + 8));
  });

  test('unknown names are ignored, order and duplicates do not matter', async () => {
    const a = await trimWasm({ wasm, keepCharts: ['line'] });
    const b = await trimWasm({ wasm, keepCharts: ['nope', 'line', 'line', 'Line'] });
    expect(Buffer.from(b.wasm).equals(Buffer.from(a.wasm))).toBe(true);
    expect(b.removed).toEqual(a.removed);
  });

  test('optimize: false runs metadce only and is larger than the optimised output', async () => {
    const plain = await trimWasm({ wasm, keepCharts: ['line'], optimize: false });
    const opt = await trimWasm({ wasm, keepCharts: ['line'] });
    expect(WebAssembly.validate(plain.wasm as BufferSource)).toBe(true);
    expect(plain.wasm.length).toBeGreaterThan(opt.wasm.length);
  });

  test('parallel calls give the bytes of sequential calls and leave no temp dirs', async () => {
    const before = tmpDirs();
    const sequential = [await trimWasm({ wasm, keepCharts: ['line'] }), await trimWasm({ wasm, keepCharts: ['histogram'] })];
    const parallel = await Promise.all([trimWasm({ wasm, keepCharts: ['line'] }), trimWasm({ wasm, keepCharts: ['histogram'] })]);
    for (const i of [0, 1]) expect(Buffer.from(parallel[i]!.wasm).equals(Buffer.from(sequential[i]!.wasm))).toBe(true);
    expect(tmpDirs().filter((n) => !before.includes(n))).toEqual([]);
  });

  test('non-wasm input throws TrimError', async () => {
    const junk = new TextEncoder().encode('not wasm');
    expect(() => listExports(junk)).toThrow('input is not a valid wasm module');
    for (const run of [async () => listExports(junk), () => trimWasm({ wasm: junk, keepCharts: ['line'] })]) {
      let err: unknown;
      try {
        await run();
      } catch (e) {
        err = e;
      }
      expect((err as Error).name).toBe('TrimError');
      expect(err).toBeInstanceOf(TrimError);
      expect((err as Error).message).toBe('input is not a valid wasm module');
      expect((err as TrimError).cause).toBeDefined();
    }
  });
});

describe('hashedFileName', () => {
  test('is <base>-<8 hex of the sha256 of the bytes>.wasm and depends on the bytes only', () => {
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    expect(hashedFileName('canvas', bytes)).toMatch(/^canvas-[0-9a-f]{8}\.wasm$/);
    expect(hashedFileName('canvas', bytes)).toBe(hashedFileName('canvas', bytes.slice()));
    expect(hashedFileName('a', bytes).slice(2)).toBe(hashedFileName('b', bytes).slice(2));
    expect(hashedFileName('canvas', new Uint8Array([0, 97, 115, 109, 1, 0, 0, 1]))).not.toBe(hashedFileName('canvas', bytes));
  });
});
