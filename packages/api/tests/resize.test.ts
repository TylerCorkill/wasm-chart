// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cancelPending, hasPending, scheduleFrame } from '../src/frame';
import { clampDpr, measure, subscribe } from '../src/resize';

describe('clampDpr', () => {
  test('no clamp when both sides fit', () => {
    expect(clampDpr(600, 300, 2)).toBe(2);
    expect(clampDpr(4096, 4096, 2)).toBe(2);
  });
  test('clamps on the wider side', () => {
    expect(clampDpr(5000, 100, 2)).toBeCloseTo(8192 / 5000, 12);
  });
  test('clamps on the taller side', () => {
    expect(clampDpr(100, 8192, 2)).toBe(1);
    expect(clampDpr(100, 16384, 2)).toBe(0.5);
  });
  test('a dpr that is 0, NaN, Infinity or negative counts as 1', () => {
    for (const bad of [0, NaN, Infinity, -2]) expect(clampDpr(600, 300, bad)).toBe(1);
  });
  test('a zero, negative or NaN size returns dpr unchanged', () => {
    expect(clampDpr(0, 300, 2)).toBe(2);
    expect(clampDpr(600, 0, 2)).toBe(2);
    expect(clampDpr(NaN, 300, 3)).toBe(3);
    expect(clampDpr(-5, 300, 3)).toBe(3);
    expect(clampDpr(0, 0, 0)).toBe(1);
  });
  test('has no floor: 100000 CSS px goes below 1', () => {
    expect(clampDpr(100000, 100, 2)).toBeCloseTo(0.08192, 12);
  });
});

describe('measure', () => {
  test('client size minus padding', () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'clientWidth', { value: 300 });
    Object.defineProperty(el, 'clientHeight', { value: 200 });
    el.style.padding = '10px 20px';
    document.body.appendChild(el);
    expect(measure(el)).toEqual({ w: 260, h: 180 });
    el.remove();
  });
});

describe('subscribe', () => {
  afterEach(() => vi.unstubAllGlobals());

  test('one observer and one DPR listener for all subscribers, removed with the last', () => {
    const observers: { observe: ReturnType<typeof vi.fn>; unobserve: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];
    class FakeObserver {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      constructor() {
        observers.push(this);
      }
    }
    const removed = vi.fn();
    const matchMediaSpy = vi.fn(() => ({ addEventListener: vi.fn(), removeEventListener: removed }));
    vi.stubGlobal('ResizeObserver', FakeObserver);
    vi.stubGlobal('matchMedia', matchMediaSpy);
    const a = document.createElement('div');
    const b = document.createElement('div');
    const sub = { onSize: vi.fn(), onDpr: vi.fn() };

    const offA = subscribe(a, sub);
    const offB = subscribe(b, sub);
    expect(observers).toHaveLength(1);
    expect(matchMediaSpy).toHaveBeenCalledTimes(1);

    offA();
    expect(observers[0]!.disconnect).not.toHaveBeenCalled();
    offB();
    offB();
    expect(observers[0]!.disconnect).toHaveBeenCalledTimes(1);
    expect(removed).toHaveBeenCalledTimes(1);

    // The next chart creates them again.
    subscribe(a, sub)();
    expect(observers).toHaveLength(2);
    expect(matchMediaSpy).toHaveBeenCalledTimes(2);
  });
});

describe('frame', () => {
  function host() {
    const calls: string[] = [];
    const chart = {
      [Symbol.for('wasmchart.internal')]: {
        frame: { paint: () => void calls.push('paint'), settle: () => void calls.push('settle') },
      },
    };
    return { chart, calls };
  }
  const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

  test('one frame: queued work first, then one paint', async () => {
    const { chart, calls } = host();
    scheduleFrame(chart, () => void calls.push('a'));
    scheduleFrame(chart);
    scheduleFrame(chart, () => void calls.push('b'));
    expect(hasPending(chart)).toBe(true);
    await nextFrame();
    await nextFrame();
    expect(calls).toEqual(['a', 'b', 'paint', 'settle']);
    expect(hasPending(chart)).toBe(false);
  });

  test('work that returns false and no plain redraw: no paint', async () => {
    const { chart, calls } = host();
    scheduleFrame(chart, () => false);
    await nextFrame();
    await nextFrame();
    expect(calls).toEqual(['settle']);
  });

  test('cancelPending drops the frame and its work', async () => {
    const { chart, calls } = host();
    const work = vi.fn();
    scheduleFrame(chart, work);
    cancelPending(chart);
    expect(hasPending(chart)).toBe(false);
    await nextFrame();
    await nextFrame();
    expect(work).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});
