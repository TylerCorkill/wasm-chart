// Container size and device pixel ratio (WART-37): one shared ResizeObserver and one DPR listener
// for every chart on the page, created with the first chart and removed with the last. Nothing
// here touches `window` or `document` at import time (D10).

/** The most device pixels either side of a chart's backing store may have. */
const MAX_SIDE = 8192;

/**
 * The device pixel ratio a chart of `cssW` x `cssH` CSS px really uses: `dpr`, lowered so that
 * neither backing-store side exceeds 8192 device px. There is no floor (a container wider than
 * 8192 CSS px gets a ratio below 1) and no cap on the area. A `dpr` that is not finite or not
 * positive counts as 1; with a side that is 0, negative or not finite the (fixed-up) `dpr` is
 * returned, since a chart of that size does no work.
 */
export function clampDpr(cssW: number, cssH: number, dpr: number): number {
  const d = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  if (!(Number.isFinite(cssW) && cssW > 0 && Number.isFinite(cssH) && cssH > 0)) return d;
  return Math.min(d, MAX_SIDE / Math.max(cssW, cssH));
}

/** `window.devicePixelRatio` now; 1 where there is no window or it is not a positive number. */
export function currentDpr(): number {
  const d = (globalThis as { devicePixelRatio?: number }).devicePixelRatio;
  return typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : 1;
}

const px = (value: string | undefined): number => {
  const n = Number.parseFloat(value ?? '');
  return Number.isFinite(n) ? n : 0;
};

/**
 * The content-box size of `el` in CSS px: `clientWidth` and `clientHeight` minus the computed
 * padding. (The border is not part of the client size.) Callers clamp the DPR themselves.
 */
export function measure(el: HTMLElement): { w: number; h: number } {
  let padW = 0;
  let padH = 0;
  if (typeof getComputedStyle === 'function') {
    const cs = getComputedStyle(el);
    padW = px(cs.paddingLeft) + px(cs.paddingRight);
    padH = px(cs.paddingTop) + px(cs.paddingBottom);
  }
  return { w: Math.max(0, el.clientWidth - padW), h: Math.max(0, el.clientHeight - padH) };
}

/** What a chart gets told. */
export interface ResizeSubscriber {
  /** The content box of the observed element has this size (CSS px). */
  onSize(w: number, h: number): void;
  /** The device pixel ratio changed (also on browser zoom). */
  onDpr(): void;
}

const subscribers = new Map<Element, Set<ResizeSubscriber>>();
let observer: ResizeObserver | undefined;
let stopDpr: (() => void) | undefined;

function onEntries(entries: ResizeObserverEntry[]): void {
  for (const entry of entries) {
    const set = subscribers.get(entry.target);
    if (set === undefined) continue;
    const box = entry.contentBoxSize?.[0];
    const w = box !== undefined ? box.inlineSize : entry.contentRect.width;
    const h = box !== undefined ? box.blockSize : entry.contentRect.height;
    for (const sub of [...set]) sub.onSize(w, h);
  }
}

/** Listens for the next DPR change; re-arms itself with the new ratio each time. */
function armDpr(): void {
  if (typeof matchMedia !== 'function') return;
  const query = matchMedia(`(resolution: ${currentDpr()}dppx)`);
  const handler = (): void => {
    stopDpr = undefined;
    armDpr();
    for (const set of [...subscribers.values()]) for (const sub of [...set]) sub.onDpr();
  };
  query.addEventListener('change', handler, { once: true });
  stopDpr = () => query.removeEventListener('change', handler);
}

/**
 * Tells `sub` about size changes of `el` and about DPR changes, until the returned function is
 * called. The observer and the DPR listener are made with the first subscriber and removed with
 * the last.
 */
export function subscribe(el: HTMLElement, sub: ResizeSubscriber): () => void {
  if (subscribers.size === 0) {
    if (typeof ResizeObserver === 'function') observer = new ResizeObserver(onEntries);
    armDpr();
  }
  let set = subscribers.get(el);
  if (set === undefined) {
    subscribers.set(el, (set = new Set()));
    observer?.observe(el);
  }
  set.add(sub);
  return () => {
    const own = subscribers.get(el);
    if (own === undefined || !own.delete(sub)) return;
    if (own.size === 0) {
      subscribers.delete(el);
      observer?.unobserve(el);
    }
    if (subscribers.size === 0) {
      observer?.disconnect();
      observer = undefined;
      stopDpr?.();
      stopDpr = undefined;
    }
  };
}
