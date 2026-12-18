// Font-change registry (WART-17). Text widths depend on the fonts the page has loaded, so when
// `document.fonts` finishes loading something every wasm instance drops its cached widths and
// every subscribed chart re-lays out. Importing this module touches no `window`/`document` (D10).

type Invalidate = () => void;

const instances: Invalidate[] = [];
const subscribers: Array<{ cb: () => void }> = [];
let attachedTo: EventTarget | undefined;

function fontFaceSet(): (EventTarget & { ready: Promise<unknown> }) | undefined {
  const doc = (globalThis as { document?: { fonts?: EventTarget & { ready: Promise<unknown> } } }).document;
  return doc?.fonts;
}

function call(fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.error('wasmchart: a font-change callback threw', err);
  }
}

// WebKit fires `loading` but never `loadingdone`, so each `loading` also waits for `document.fonts.ready`
// and runs the callbacks from there when `loadingdone` did not (WART-51). `viaReady` makes the event
// that may follow `ready` (Chrome, Firefox) a no-op, so one load cycle runs the callbacks once.
let sawDone = false;
let viaReady = false;

function run(): void {
  for (const invalidate of [...instances]) call(invalidate);
  for (const sub of [...subscribers]) call(sub.cb);
}

function onLoadingDone(): void {
  sawDone = true;
  if (viaReady) {
    viaReady = false;
    return;
  }
  run();
}

function onLoading(): void {
  sawDone = false;
  viaReady = false;
  const fonts = fontFaceSet();
  if (!fonts) return;
  void Promise.resolve(fonts.ready).then(() => {
    if (sawDone) return;
    viaReady = true;
    run();
  }, () => {});
}

function attach(): void {
  if (attachedTo) return;
  const fonts = fontFaceSet();
  if (!fonts) return;
  fonts.addEventListener('loading', onLoading);
  fonts.addEventListener('loadingdone', onLoadingDone);
  attachedTo = fonts;
}

function detachIfIdle(): void {
  if (!attachedTo || subscribers.length > 0 || instances.length > 0) return;
  attachedTo.removeEventListener('loading', onLoading);
  attachedTo.removeEventListener('loadingdone', onLoadingDone);
  attachedTo = undefined;
}

/**
 * Registers a wasm instance's `text_measure_invalidate`. Called once per instance by the shared
 * load path. There is no unregister: a page has at most two instances.
 * @internal Not part of the public API.
 */
export function registerInvalidate(fn: () => void): void {
  instances.push(fn);
  attach();
}

/**
 * Resolves when the page's fonts have finished loading, so a first layout measures real
 * widths. Resolves immediately where there is no `document.fonts` (servers).
 */
export function fontsReady(): Promise<void> {
  const fonts = fontFaceSet();
  if (!fonts) return Promise.resolve();
  return Promise.resolve(fonts.ready).then(() => undefined);
}

/**
 * Calls `cb` after the page finishes loading fonts (the `loadingdone` event of
 * `document.fonts`), once every wasm instance has dropped its cached text widths, so a layout
 * run inside `cb` measures with the new fonts. The same callback subscribed twice is called
 * twice. Returns an unsubscribe function; calling it again does nothing. A no-op on the server.
 */
export function onFontsChanged(cb: () => void): () => void {
  const sub = { cb };
  subscribers.push(sub);
  attach();
  return () => {
    const i = subscribers.indexOf(sub);
    if (i < 0) return;
    subscribers.splice(i, 1);
    detachIfIdle();
  };
}
