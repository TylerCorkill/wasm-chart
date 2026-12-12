// Hover, leave and click events and the default tooltip (WART-38). Pointer listeners sit on the
// chart's canvas; hit-testing runs in wasm (`hit_test`), at most once per animation frame for
// hover. Handlers live here, on the JS side of the chart, so `on()` works before the engine is
// loaded and survives rebuilds.
import type { WasmHandle } from './define-chart';
import type { ChartSpec } from './generated/spec';
import { Tooltip, type TooltipContent } from './tooltip';

/** A line chart's datum: the data vertex under the pointer. */
export interface LineDatum {
  /** A `Date` when the x axis is a time axis. */
  x: number | Date;
  y: number;
}

/** A histogram bin. */
export interface HistogramBin {
  /** Lower edge, included. */
  x0: number;
  /** Upper edge, excluded (included for the last bin). */
  x1: number;
  /** Number of values in the bin. */
  count: number;
  /** The bin's y value after normalisation: the count, the density or the percent. */
  value: number;
}

/** One data item under the pointer. */
export interface ChartItem {
  /** Series id for a line chart; `null` for a histogram. */
  series: string | null;
  /** The row of the input data (not the sorted position), or the bin index of a histogram. */
  index: number;
  datum: LineDatum | HistogramBin;
  /** Where the item is drawn: CSS px relative to the canvas (a line's vertex; the top centre of a bin, its baseline when empty). */
  point: { x: number; y: number };
}

/**
 * Passed to `hover` and `click` handlers. The item fields (`series`, `index`, `datum`, `point`) are
 * those of the primary item: for a line chart the series whose vertex is nearest the pointer's y,
 * among `items`.
 */
export interface ChartPointerEvent extends ChartItem {
  type: 'hover' | 'click';
  /** Every item at the pointer's x, in series order, the primary one included. */
  items: ChartItem[];
  /** The pointer, CSS px relative to the canvas. */
  pointer: { x: number; y: number };
  nativeEvent: PointerEvent;
}

/** Passed to `leave` handlers. */
export interface ChartLeaveEvent {
  type: 'leave';
  /** `null` when the chart raised the event itself, e.g. when it was destroyed while hovered. */
  nativeEvent: PointerEvent | null;
}

type EventName = 'hover' | 'click' | 'leave';

/** What the wasm `hit_test` returns for a line chart. */
interface RawItem {
  seriesIndex: number;
  index: number;
  x: number;
  y: number;
  px: number;
  py: number;
  color: string;
}
interface RawBin {
  index: number;
  x0: number;
  x1: number;
  count: number;
  value: number;
  px: number;
  py: number;
  /** The last bin, whose upper edge is included. */
  last: boolean;
}
type RawHit =
  | { kind: 'line'; primary: number; xIsTime: boolean; items: RawItem[] }
  | { kind: 'histogram'; xIsTime: false; items: RawBin[] };

/** @internal What the events need from the chart handle. */
export interface EventHost {
  canvas(): HTMLCanvasElement;
  spec(): ChartSpec;
  /** The wasm handle once a chart is built on it; `undefined` before (and after `destroy`). */
  wasm(): WasmHandle | undefined;
  disposers: (() => void)[];
  specDomHooks: ((spec: ChartSpec) => void)[];
  canvasHooks: ((created: HTMLCanvasElement, replaced: HTMLCanvasElement) => void)[];
}

/** @internal */
export interface Events {
  on(event: string, fn: (e: never) => void): () => void;
  clearHover(): void;
}

/** Movement of this many CSS px or more between down and up is a drag, not a click. */
const CLICK_SLOP = 5;

interface SeriesLike {
  id?: string;
  name?: string;
}

/** @internal Wires pointer listeners, handlers and the tooltip for one chart. */
export function createEvents(host: EventHost): Events {
  const handlers: Record<EventName, ((e: never) => void)[]> = { hover: [], click: [], leave: [] };
  let canvas = host.canvas();
  /** `"<seriesIndex>:<index>"` of the primary item under the pointer. */
  let target: string | null = null;
  let pending: PointerEvent | null = null;
  let frame: number | undefined;
  let down: { x: number; y: number } | null = null;
  let tooltip: Tooltip | undefined;
  let destroyed = false;

  const report = (err: unknown): void => console.error('wasmchart:', err);

  function emit(name: EventName, event: ChartPointerEvent | ChartLeaveEvent): void {
    for (const fn of [...handlers[name]]) {
      try {
        fn(event as never);
      } catch (err) {
        report(err);
      }
    }
  }

  function hit(clientX: number, clientY: number): { raw: RawHit; at: { x: number; y: number } } | undefined {
    const h = host.wasm();
    if (h === undefined) return undefined;
    const rect = canvas.getBoundingClientRect();
    const at = { x: clientX - rect.left, y: clientY - rect.top };
    const raw = h.hit_test(at.x, at.y) as RawHit | null;
    return raw === null ? undefined : { raw, at };
  }

  function seriesOf(i: number): SeriesLike {
    const list = (host.spec() as { series?: SeriesLike[] }).series;
    return list?.[i] ?? {};
  }

  /** The public items of `raw`, and the index of the primary one. */
  function itemsOf(raw: RawHit): { items: ChartItem[]; primary: number } {
    if (raw.kind === 'line') {
      return {
        primary: raw.primary,
        items: raw.items.map((it) => ({
          series: seriesOf(it.seriesIndex).id ?? String(it.seriesIndex),
          index: it.index,
          datum: { x: raw.xIsTime ? new Date(it.x) : it.x, y: it.y },
          point: { x: it.px, y: it.py },
        })),
      };
    }
    return {
      primary: 0,
      items: raw.items.map((b) => ({
        series: null,
        index: b.index,
        datum: { x0: b.x0, x1: b.x1, count: b.count, value: b.value },
        point: { x: b.px, y: b.py },
      })),
    };
  }

  function payload(
    type: 'hover' | 'click',
    found: { raw: RawHit; at: { x: number; y: number } },
    nativeEvent: PointerEvent,
  ): ChartPointerEvent {
    const { items, primary } = itemsOf(found.raw);
    const p = items[primary]!;
    return { type, ...p, items, pointer: found.at, nativeEvent };
  }

  function keyOf(raw: RawHit): string {
    return raw.kind === 'line'
      ? `${raw.items[raw.primary]!.seriesIndex}:${raw.items[raw.primary]!.index}`
      : `0:${raw.items[0]!.index}`;
  }

  function showTooltip(raw: RawHit, anchor: { x: number; y: number }): void {
    if (tooltip === undefined) return;
    const h = host.wasm();
    if (h === undefined) return;
    let content: TooltipContent;
    if (raw.kind === 'line') {
      content = {
        x: h.format_x(raw.items[raw.primary]!.x),
        rows: raw.items.map((it) => {
          const s = seriesOf(it.seriesIndex);
          return { color: it.color, name: s.name ?? s.id ?? '', value: h.format_y(it.y) };
        }),
      };
    } else {
      const b = raw.items[0]!;
      const spec = host.spec() as { y?: { normalize?: string } };
      content = {
        x: `[${h.format_x(b.x0)}, ${h.format_x(b.x1)}${b.last ? ']' : ')'}`,
        rows: [{ name: spec.y?.normalize ?? 'count', value: h.format_y(b.value) }],
      };
    }
    tooltip.show(content, anchor);
  }

  /** The hover hit-test for the pointer event `e`. */
  function runHover(e: PointerEvent): void {
    const found = hit(e.clientX, e.clientY);
    if (found === undefined) {
      if (target !== null) {
        target = null;
        tooltip?.hide();
        emit('leave', { type: 'leave', nativeEvent: e });
      }
      return;
    }
    const key = keyOf(found.raw);
    if (key === target) return;
    target = key;
    const event = payload('hover', found, e);
    showTooltip(found.raw, event.point);
    emit('hover', event);
  }

  function queue(e: PointerEvent): void {
    pending = e;
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      const e = pending;
      pending = null;
      if (e !== null && !destroyed) runHover(e);
    });
  }

  function cancelFrame(): void {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    pending = null;
  }

  function leave(nativeEvent: PointerEvent | null): void {
    cancelFrame();
    if (target === null) return;
    target = null;
    tooltip?.hide();
    emit('leave', { type: 'leave', nativeEvent });
  }

  const onMove = (e: PointerEvent): void => {
    if (e.isPrimary) queue(e);
  };
  const onDown = (e: PointerEvent): void => {
    if (!e.isPrimary) return;
    down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    queue(e);
  };
  const onUp = (e: PointerEvent): void => {
    if (!e.isPrimary) return;
    // A pending hover is flushed first, so `hover` comes before `click`.
    if (pending !== null) {
      const p = pending;
      cancelFrame();
      runHover(p);
    }
    const start = down;
    down = null;
    if (start === null || e.button !== 0) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) >= CLICK_SLOP) return;
    const found = hit(e.clientX, e.clientY);
    if (found !== undefined) emit('click', payload('click', found, e));
  };
  const onLeave = (e: PointerEvent): void => {
    if (!e.isPrimary) return;
    down = null;
    leave(e);
  };

  function attach(c: HTMLCanvasElement): void {
    c.addEventListener('pointermove', onMove);
    c.addEventListener('pointerdown', onDown);
    c.addEventListener('pointerup', onUp);
    c.addEventListener('pointerleave', onLeave);
    c.addEventListener('pointercancel', onLeave);
  }
  function detach(c: HTMLCanvasElement): void {
    c.removeEventListener('pointermove', onMove);
    c.removeEventListener('pointerdown', onDown);
    c.removeEventListener('pointerup', onUp);
    c.removeEventListener('pointerleave', onLeave);
    c.removeEventListener('pointercancel', onLeave);
  }

  function clearHover(): void {
    cancelFrame();
    target = null;
    tooltip?.hide();
  }

  /** Applies `theme` and `tooltip` of `spec` to the container. */
  function sync(spec: ChartSpec): void {
    const container = canvas.parentElement;
    if (container === null) return;
    const s = spec as { theme?: string; tooltip?: boolean };
    container.setAttribute('data-wasmchart-theme', s.theme === 'dark' ? 'dark' : 'light');
    if (s.tooltip === false) {
      tooltip?.remove();
      tooltip = undefined;
    } else if (tooltip === undefined) {
      tooltip = new Tooltip(container);
    } else {
      tooltip.moveTo(container);
    }
  }

  attach(canvas);
  sync(host.spec());
  host.canvasHooks.push((created, replaced) => {
    detach(replaced);
    canvas = created;
    attach(created);
  });
  host.specDomHooks.push((spec) => {
    clearHover();
    sync(spec);
  });
  host.disposers.push(() => {
    destroyed = true;
    detach(canvas);
    leave(null);
    tooltip?.remove();
    tooltip = undefined;
    handlers.hover.length = handlers.click.length = handlers.leave.length = 0;
  });

  return {
    on(event, fn) {
      if (!(event in handlers)) throw new TypeError(`wasmchart: unknown event "${event}"`);
      if (typeof fn !== 'function') throw new TypeError('wasmchart: on() expects a function');
      const list = handlers[event as EventName];
      list.push(fn);
      return () => {
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      };
    },
    clearHover,
  };
}

/**
 * @internal Clears the hover state of `chart` without raising an event and hides its tooltip.
 * Called after a layout-causing resize (WART-37); not exported from the package.
 */
export function clearHover(chart: unknown): void {
  const internal = (chart as Record<symbol, { events?: Events } | undefined>)[Symbol.for('wasmchart.internal')];
  internal?.events?.clearHover();
}
