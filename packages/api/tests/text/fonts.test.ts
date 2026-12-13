import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Each test gets a fresh `fonts.ts` (its registry is module-level and has no unregister path).
async function fresh() {
  vi.resetModules();
  return import('../../src/text/fonts');
}

function stubFonts() {
  const fonts = new EventTarget() as EventTarget & { ready: Promise<unknown> };
  fonts.ready = Promise.resolve(fonts);
  // Only `loadingdone` listeners are counted; the extra `loading` listener is the WebKit fallback (WART-51).
  const add = vi.fn();
  const remove = vi.fn();
  const addEventListener = fonts.addEventListener.bind(fonts);
  const removeEventListener = fonts.removeEventListener.bind(fonts);
  fonts.addEventListener = (type, ...rest) => {
    if (type === 'loadingdone') add(type);
    addEventListener(type, ...rest);
  };
  fonts.removeEventListener = (type, ...rest) => {
    if (type === 'loadingdone') remove(type);
    removeEventListener(type, ...rest);
  };
  (globalThis as { document?: unknown }).document = { fonts };
  return { fonts, add, remove, fire: () => fonts.dispatchEvent(new Event('loadingdone')) };
}

afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
  vi.restoreAllMocks();
});

describe('fonts listener lifecycle', () => {
  let s: ReturnType<typeof stubFonts>;
  beforeEach(() => {
    s = stubFonts();
  });

  it('attaches on the first registerInvalidate, once', async () => {
    const { registerInvalidate } = await fresh();
    expect(s.add).not.toHaveBeenCalled();
    registerInvalidate(() => undefined);
    registerInvalidate(() => undefined);
    expect(s.add).toHaveBeenCalledTimes(1);
    expect(s.add.mock.calls[0]?.[0]).toBe('loadingdone');
  });

  it('attaches on the first subscription, once', async () => {
    const { onFontsChanged } = await fresh();
    expect(s.add).not.toHaveBeenCalled();
    onFontsChanged(() => undefined);
    onFontsChanged(() => undefined);
    expect(s.add).toHaveBeenCalledTimes(1);
  });

  it('with subscribers only, removes after the last unsubscribe and re-attaches on the next subscribe', async () => {
    const { onFontsChanged } = await fresh();
    const a = onFontsChanged(() => undefined);
    const b = onFontsChanged(() => undefined);
    a();
    expect(s.remove).not.toHaveBeenCalled();
    b();
    expect(s.remove).toHaveBeenCalledTimes(1);
    onFontsChanged(() => undefined);
    expect(s.add).toHaveBeenCalledTimes(2);
  });

  it('with an instance registered, stays attached after the last unsubscribe', async () => {
    const { onFontsChanged, registerInvalidate } = await fresh();
    registerInvalidate(() => undefined);
    const off = onFontsChanged(() => undefined);
    off();
    expect(s.remove).not.toHaveBeenCalled();
    expect(s.add).toHaveBeenCalledTimes(1);
  });

  it('calls every registered invalidate, then every subscriber, once per event', async () => {
    const { onFontsChanged, registerInvalidate } = await fresh();
    const order: string[] = [];
    onFontsChanged(() => order.push('sub1'));
    registerInvalidate(() => order.push('inv1'));
    onFontsChanged(() => order.push('sub2'));
    registerInvalidate(() => order.push('inv2'));
    s.fire();
    expect(order).toEqual(['inv1', 'inv2', 'sub1', 'sub2']);
    s.fire();
    expect(order).toHaveLength(8);
  });

  it('does not deduplicate a callback, and a second unsubscribe is a no-op', async () => {
    const { onFontsChanged } = await fresh();
    const cb = vi.fn();
    const off1 = onFontsChanged(cb);
    onFontsChanged(cb);
    s.fire();
    expect(cb).toHaveBeenCalledTimes(2);
    off1();
    off1();
    s.fire();
    expect(cb).toHaveBeenCalledTimes(3);
  });

  it('keeps going when a callback throws', async () => {
    const { onFontsChanged, registerInvalidate } = await fresh();
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const after = vi.fn();
    registerInvalidate(() => {
      throw new Error('boom');
    });
    onFontsChanged(after);
    s.fire();
    expect(after).toHaveBeenCalledTimes(1);
    expect(err).toHaveBeenCalled();
  });

  it('WebKit: `loading` without `loadingdone` runs the callbacks once, when `ready` resolves', async () => {
    const { onFontsChanged } = await fresh();
    const cb = vi.fn();
    onFontsChanged(cb);
    s.fonts.dispatchEvent(new Event('loading'));
    await vi.waitFor(() => expect(cb).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('`loading` then `loadingdone` runs the callbacks once, whichever comes first', async () => {
    const { onFontsChanged } = await fresh();
    const cb = vi.fn();
    onFontsChanged(cb);
    s.fonts.dispatchEvent(new Event('loading'));
    s.fire();
    await new Promise((r) => setTimeout(r, 10));
    expect(cb).toHaveBeenCalledTimes(1);
    // ready first, then the event (the other order)
    s.fonts.dispatchEvent(new Event('loading'));
    await new Promise((r) => setTimeout(r, 10));
    s.fire();
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('fontsReady returns document.fonts.ready', async () => {
    const { fontsReady } = await fresh();
    let release!: () => void;
    s.fonts.ready = new Promise((r) => (release = () => r(undefined)));
    let done = false;
    void fontsReady().then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    release();
    await vi.waitFor(() => expect(done).toBe(true));
  });
});

describe('fonts without a document', () => {
  it('is a no-op on the server', async () => {
    const { fontsReady, onFontsChanged, registerInvalidate } = await fresh();
    await expect(fontsReady()).resolves.toBeUndefined();
    const off = onFontsChanged(() => undefined);
    registerInvalidate(() => undefined);
    expect(() => off()).not.toThrow();
  });

  it('fontsReady resolves when document has no fonts', async () => {
    (globalThis as { document?: unknown }).document = {};
    const { fontsReady } = await fresh();
    await expect(fontsReady()).resolves.toBeUndefined();
  });
});
