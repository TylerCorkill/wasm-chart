import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { setWarningsEnabled, warn } from '../src/warn';

let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  setWarningsEnabled(true);
});

afterEach(() => {
  warnSpy.mockRestore();
  setWarningsEnabled(true);
});

const entry = { code: 'W000', path: 'warn', message: 'test warning' };

describe('warn', () => {
  test('the same chart and line twice prints once', () => {
    const chart = {};
    warn(chart, entry);
    warn(chart, entry);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith('[wasmchart W000] warn: test warning');
  });

  test('two charts print one line each', () => {
    warn({}, entry);
    warn({}, entry);
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  test('a different line on the same chart prints', () => {
    const chart = {};
    warn(chart, entry);
    warn(chart, { ...entry, message: 'another' });
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  test('an empty path leaves out the path', () => {
    warn({}, { code: 'W000', path: '', message: 'test warning' });
    expect(warnSpy).toHaveBeenCalledWith('[wasmchart W000] test warning');
  });

  test('setWarningsEnabled(false) silences everything, and a line is not remembered while off', () => {
    const chart = {};
    setWarningsEnabled(false);
    warn(chart, entry);
    expect(warnSpy).not.toHaveBeenCalled();
    setWarningsEnabled(true);
    warn(chart, entry);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});
