// The chart handle `createChart` returns (WART-28, WART-36): update, setData and destroy over
// one canvas and one wasm `Handle`, plus the internal and test hooks later tickets build on.
import { toColumns, type DataInput } from './data/columns';
import { ingest, type DataSetHandle, type GlueExports } from './data/ingest';
import { planSlots } from './data/slots';
import type { ChartDef, WasmExports, WasmHandle } from './define-chart';
import { ChartSpecError } from './errors';
import { clearHover, createEvents, type ChartLeaveEvent, type ChartPointerEvent } from './events';
import { cancelPending, hasPending, scheduleFrame } from './frame';
import type { ChartSpec } from './generated/spec';
import { hooks } from './hooks';
import type { Loader } from './loader';
import { recoveryState, trackChart } from './recovery';
import { getChart } from './registry';
import { clampDpr, currentDpr, measure, subscribe } from './resize';
import { firstAffectedStage, isPlainObject, mergeSpec, Stage, type EntryStage } from './spec-diff';
import { warn } from './warn';

/**
 * A chart created by `createChart`: change it with `update` and `setData`, remove it with
 * `destroy`.
 */
export interface Chart<S extends ChartSpec = ChartSpec> {
  /**
   * Changes the chart. `partial` is deep-merged into the current spec: plain objects merge key
   * by key, arrays and data are replaced whole, and a key set to `undefined` is removed, so its
   * default applies again. Only the work the change needs is redone; data is read again only
   * when the data object itself is a new one. Changing `type` treats `partial` as the whole new
   * spec and builds a new chart in a new `<canvas>`. Redrawing happens on the next animation
   * frame; several calls in one task share one redraw.
   * @throws ChartSpecError when the merged spec or its data is invalid; the chart is unchanged
   * @throws Error after `destroy()`
   */
  update(partial: DeepPartial<S>): void;
  /**
   * Replaces one series' data and redraws. Line: `seriesId` is a series `id`. Histogram: the
   * only id is `'data'`. Always reads `columns` again, even if it is the object given before,
   * so it also picks up values changed in place. Other series keep their data.
   * @throws ChartSpecError for an unknown id or invalid columns; the old data stays
   * @throws Error after `destroy()`
   */
  setData(seriesId: string, columns: DataInput): void;
  /**
   * Removes the chart: stops its listeners, cancels a pending redraw, releases its wasm and GPU
   * memory and removes the `<canvas>` it added (never the container). Safe to call twice. The
   * engine's own memory is kept for later charts.
   */
  destroy(): void;
  /**
   * Measures the container again and redraws synchronously, even if its size has not changed.
   * The chart does this by itself when the container or the device pixel ratio changes; call it
   * where no resize is reported. The container needs a definite size and no padding or border
   * (labels and tooltip line up with the content box only without padding). A container of
   * zero width or height is left alone. Before the chart is built it only notes the size.
   * @throws Error after `destroy()`
   */
  resize(): void;
  /**
   * The chart as an SVG document string, at its current CSS size (the device pixel ratio does
   * not matter). It shows the chart as last changed, even if the next redraw is still pending.
   * A chart with no size gives an empty `<svg width="0" height="0">`. Both packages give the
   * same text for the same chart. Works without a DOM beyond the chart itself.
   * @throws Error before the chart is built, or when its build failed (`wasmchart: chart is not ready`)
   * @throws Error after `destroy()`
   */
  toSVG(): string;
  /**
   * What draws this chart: `'canvas2d'` for `@wasmchart/canvas`; `'webgpu'` or `'webgl2'` for
   * `@wasmchart/gpu`, chosen once per page. `null` until the renderer is known, and when the
   * GPU could not be acquired. It never changes after a GPU loss: charts are redrawn on the
   * same backend, or stay blank when it cannot be recovered.
   */
  readonly backend: Backend | null;
  /**
   * Subscribes to pointer events on the chart's plot area; returns the function that unsubscribes.
   *
   * - `hover`: the item under the pointer changed. It fires again only when the primary item
   *   (series and index) changes, not while the pointer moves within it. Hit-testing runs at most
   *   once per animation frame.
   * - `click`: a primary-button press and release on the plot area with less than 5 CSS px of
   *   movement, when there is an item under the pointer. `hover` for the same item has fired
   *   before it, also for a tap.
   * - `leave`: the pointer left the plot area or the canvas, or was cancelled.
   *
   * Handlers can be added before the chart is drawn, stay through `update` and `setData` (which
   * clear the hover state silently, so the next move gives a fresh `hover`) and are removed by
   * `destroy`. An error thrown by a handler is reported with `console.error` and does not stop
   * the others.
   */
  on(event: 'hover' | 'click', fn: (e: ChartPointerEvent) => void): () => void;
  on(event: 'leave', fn: (e: ChartLeaveEvent) => void): () => void;
}

/** What draws a chart. */
export type Backend = 'canvas2d' | 'webgpu' | 'webgl2';

/** `T` with every key optional, all the way down; arrays and typed arrays stay whole. */
export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends readonly unknown[] | ArrayBufferView
    ? T[K]
    : T[K] extends object
      ? DeepPartial<T[K]>
      : T[K];
};

/** How a package makes its wasm handle, and how the chart reaches the engine. */
export interface HandleConfig {
  loader: Loader<WasmExports>;
  makeHandle: (wasm: WasmExports, canvas: HTMLCanvasElement) => WasmHandle | Promise<WasmHandle>;
  /** Makes a handle without waiting, for a type change; defaults to `makeHandle` when that is synchronous. */
  makeHandleSync?: (wasm: WasmExports, canvas: HTMLCanvasElement) => WasmHandle;
  /** Extra functions for the test hook (X7), e.g. the gpu package's `loseDevice`. */
  testHooks?: Record<string, () => void>;
}

const DESTROYED = 'wasmchart: chart has been destroyed';
const NOT_READY = 'wasmchart: chart is not ready';
const TEST_WASM ='wasmchart: test hooks need the test wasm build';

function report(err: unknown): void {
  console.error('wasmchart:', err);
}

/** A build error from Rust is a plain `{ path, message }` object. */
function isRustError(err: unknown): err is { path: string; message: string } {
  return (
    typeof err === 'object' &&
    err !== null &&
    typeof (err as { path?: unknown }).path === 'string' &&
    typeof (err as { message?: unknown }).message === 'string'
  );
}

function asSpecError(err: unknown): unknown {
  return isRustError(err) ? new ChartSpecError(err.path, err.message) : err;
}

/** The chart type `spec` names, which must be registered. */
export function chartDefOf(spec: unknown): ChartDef {
  const type = (spec as { type?: unknown } | null | undefined)?.type;
  if (typeof type !== 'string') throw new ChartSpecError('type', 'missing chart type');
  const def = getChart(type);
  if (def === undefined) {
    throw new ChartSpecError(
      'type',
      `chart "${type}" is not registered; import { ${type} } and pass it to register()`,
    );
  }
  return def;
}

/** A canvas the way the SDK adds it: fills its container. The renderer sizes its backing store. */
export function makeCanvas(doc: Document): HTMLCanvasElement {
  const canvas = doc.createElement('canvas');
  canvas.style.cssText = 'display:block; width:100%; height:100%';
  return canvas;
}

/** `spec` with the value at `path` (keys and array indices) replaced, copying along the way. */
function withValue(spec: unknown, path: (string | number)[], value: unknown): unknown {
  const [head, ...rest] = path;
  if (head === undefined) return value;
  if (Array.isArray(spec)) {
    const copy = spec.slice();
    copy[head as number] = withValue(copy[head as number], rest, value);
    return copy;
  }
  const copy = { ...(spec as Record<string, unknown>) };
  copy[head as string] = withValue(copy[head as string], rest, value);
  return copy;
}

/**
 * @internal The state behind one chart. `createChart` returns `chart`, a plain object with the
 * three public methods and the two hook symbols, so none of this state is visible on it.
 */
export class ChartHandle {
  /** What `createChart` returns. */
  readonly chart: Chart;
  private spec: ChartSpec;
  /** The chart type as registered when the chart (or its pending type change) was made. */
  private def: ChartDef;
  private canvas: HTMLCanvasElement;
  private wasm: WasmExports | undefined;
  private h: WasmHandle | undefined;
  /** A chart has been built on `h`; before that `update` and `setData` only store the spec. */
  private built = false;
  /** The first build threw: the chart stays blank and `toSVG` says it is not ready. */
  private failed = false;
  /** The user's data object behind each dataset slot in Rust (`null` for a free slot). */
  private slots: (unknown | null)[] = [];
  private destroyed = false;
  /** The first build is still to come (loading, or waiting for a size). */
  private loading = true;
  /** The handle exists, but the container had no size: the first build waits for one. */
  private deferred = false;
  /** The container's content size as last measured or observed (CSS px). */
  private latest: { w: number; h: number };
  /** The size and (effective) DPR of the most recent layout or build. */
  private used = { w: 0, h: 0, dpr: 0 };
  private waiters: (() => void)[] = [];

  /** Cleanup run by `destroy`, last pushed first (ResizeObserver, listeners, tooltip, ...). */
  readonly disposers: (() => void)[] = [];
  /** Called after every successful `update`, `replaceSpec` and `setData` with the stored spec. */
  readonly specDomHooks: ((spec: ChartSpec) => void)[] = [];
  /** Called after a type change swapped the canvas, before the `specDomHooks`. */
  readonly canvasHooks: ((created: HTMLCanvasElement, replaced: HTMLCanvasElement) => void)[] = [];

  constructor(
    private readonly cfg: HandleConfig,
    spec: ChartSpec,
    def: ChartDef,
    canvas: HTMLCanvasElement,
    /** The element the canvas lives in; its content box is the chart's size. */
    private readonly container: HTMLElement,
    size: { w: number; h: number },
  ) {
    this.latest = size;
    this.spec = spec;
    this.def = def;
    this.canvas = canvas;

    const events = createEvents({
      canvas: () => this.canvas,
      spec: () => this.spec,
      wasm: () => (this.built ? this.h : undefined),
      disposers: this.disposers,
      specDomHooks: this.specDomHooks,
      canvasHooks: this.canvasHooks,
    });
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    const internal = {
      replaceSpec: (full: ChartSpec): void => this.replaceSpec(full),
      disposers: this.disposers,
      specDomHooks: this.specDomHooks,
      canvasHooks: this.canvasHooks,
      events,
      frame: { paint: () => this.paint(), settle: () => this.settle() },
    };
    const test = {
      counters: (): unknown => this.counters(),
      whenRendered: (): Promise<void> => this.whenRendered(),
      svg: (): string => this.svg(),
      ...cfg.testHooks,
    };
    // Redrawn by the page's GPU recovery (WART-40) until destroyed.
    this.disposers.push(trackChart({ recover: () => this.recover() }));
    const chart: Chart = {
      update: (partial) => this.update(partial),
      setData: (seriesId, columns) => this.setData(seriesId, columns),
      destroy: () => this.destroy(),
      resize: () => this.resize(),
      on: ((event: string, fn: (e: never) => void) => events.on(event, fn)) as Chart['on'],
      toSVG: () => this.toSVG(),
      get backend() {
        return self.backend();
      },
    };
    Object.defineProperty(chart, Symbol.for('wasmchart.internal'), { value: internal, enumerable: false });
    Object.defineProperty(chart, Symbol.for('wasmchart.test'), { value: test, enumerable: false });
    this.chart = chart;
  }

  /** Loads the engine, makes the handle and builds the chart; errors go to `console.error`. */
  start(): void {
    this.disposers.push(
      subscribe(this.container, {
        onSize: (w, h) => {
          this.latest = { w, h };
          this.changed();
        },
        onDpr: () => this.changed(),
      }),
    );
    this.run()
      .catch(report)
      .finally(() => {
        this.loading = false;
        this.settle();
      });
  }

  private async run(): Promise<void> {
    const wasm = (await this.cfg.loader.load()) as WasmExports;
    if (this.destroyed) return;
    this.wasm = wasm;
    const h = await this.cfg.makeHandle(wasm, this.canvas);
    if (this.destroyed) {
      h.free();
      return;
    }
    this.h = h;
    // The renderer is known now: the package learns that the device was acquired.
    if (this.backend() !== null) hooks.onAcquired();
    // The size to build at is the latest one measured or observed while the engine loaded.
    if (!this.usable()) {
      // A chart with no size stays blank until it gets one (`changed`, `resize`).
      this.deferred = true;
      h.set_size(0, 0, clampDpr(0, 0, currentDpr()));
      return;
    }
    this.buildFirst();
  }

  /** The latest size is a real one. */
  private usable(): boolean {
    return this.latest.w > 0 && this.latest.h > 0;
  }

  /** Sizes the handle for the latest size and builds and draws the stored spec on it. */
  private buildFirst(): void {
    const { w, h } = this.latest;
    const dpr = this.effectiveDpr(w, h);
    this.h!.set_size(w, h, dpr);
    this.used = { w, h, dpr };
    this.deferred = false;
    try {
      this.firstBuild();
    } catch (err) {
      this.failed = true;
      throw err;
    }
  }

  /** The DPR a chart of this size uses now; prints W090 when it is lowered. */
  private effectiveDpr(w: number, h: number): number {
    const raw = currentDpr();
    const dpr = clampDpr(w, h, raw);
    if (dpr < raw) {
      const n = (x: number): string => Number(x.toFixed(2)).toString();
      warn(this.chart, {
        code: 'W090',
        path: '',
        message: `chart is ${Math.round(w)}×${Math.round(h)} CSS px; device pixel ratio lowered from ${n(raw)} to ${n(dpr)} to stay under 8192 px per side`,
      });
    }
    return dpr;
  }

  /** Whether the latest size or the DPR now differs from what the last layout used. */
  private differs(): boolean {
    if (!this.usable()) return false;
    if (this.deferred) return true;
    const { w, h } = this.latest;
    return w !== this.used.w || h !== this.used.h || clampDpr(w, h, currentDpr()) !== this.used.dpr;
  }

  /** The observer or the DPR listener reported a change: one frame lays the chart out again if needed. */
  private changed(): void {
    if (this.destroyed || this.failed || (!this.built && !this.deferred)) return;
    if (this.differs() || hasPending(this.chart)) scheduleFrame(this.chart, () => this.relayout(false));
  }

  /**
   * Stages 6 to 8 for the latest size. Returns whether something needs painting: `false` when
   * nothing differs, the size is empty, or the first build has just drawn.
   */
  private relayout(force: boolean): boolean {
    if (this.destroyed || this.h === undefined || !this.usable()) return false;
    if (!force && !this.differs()) return false;
    if (!this.built) {
      if (!this.deferred) return false;
      try {
        this.buildFirst();
      } catch (err) {
        report(err);
      }
      return false;
    }
    const { w, h } = this.latest;
    const dpr = this.effectiveDpr(w, h);
    this.h.resize(w, h, dpr);
    this.used = { w, h, dpr };
    clearHover(this.chart);
    return true;
  }

  private resize(): void {
    this.guard();
    this.latest = measure(this.container);
    // No handle yet: the size is kept for the first build, and nothing is laid out.
    if (this.h === undefined || (!this.built && !this.deferred) || !this.usable()) return;
    cancelPending(this.chart);
    if (this.relayout(true)) this.paint();
    this.settle();
  }

  private paint(): void {
    // During a GPU loss the chart stays dirty: the recovery draws its latest scene once (WART-40).
    if (this.destroyed || this.h === undefined || recoveryState() !== 'ok') return;
    try {
      this.h.render();
    } catch (err) {
      report(err);
    }
  }

  /** `'canvas2d'` for a handle without a GPU renderer; `null` before there is a handle. */
  private backend(): Backend | null {
    const h = this.h;
    if (h === undefined) return null;
    return (h.backend?.() ?? 'canvas2d') as Backend;
  }

  private toSVG(): string {
    this.guard();
    if (this.h === undefined || this.failed) throw new Error(NOT_READY);
    return this.h.to_svg();
  }

  /** Builds the stored spec on the handle and draws it once. */
  private firstBuild(): void {
    const h = this.h!;
    this.slots = this.buildOn(h, this.spec, this.def);
    this.built = true;
    this.drainWarnings();
    // While the page recovers from a GPU loss the recovery draws it.
    if (recoveryState() === 'ok') h.render();
  }

  /** Ingests the data of `spec`, builds it on `h` and returns the slot table. Frees what it made on failure. */
  private buildOn(h: WasmHandle, spec: ChartSpec, def: ChartDef): (unknown | null)[] {
    const wasm = this.wasm!;
    const plan = planSlots(spec, []);
    const sets: DataSetHandle[] = [];
    try {
      for (const i of plan.ingests) {
        sets.push(ingest(wasm as unknown as GlueExports, toColumns(i.obj as DataInput, i.path), i.path));
      }
    } catch (err) {
      for (const set of sets) set.free();
      throw err;
    }
    h.set_datasets(sets);
    try {
      def.getBuild(wasm)(h, plan.slotted);
    } catch (err) {
      throw asSpecError(err);
    }
    return plan.table;
  }

  private drainWarnings(): void {
    for (const entry of this.h!.warnings()) warn(this.chart, entry);
  }

  private guard(): void {
    if (this.destroyed) throw new Error(DESTROYED);
  }

  private update(partial: DeepPartial<ChartSpec>): void {
    this.guard();
    if (!isPlainObject(partial)) throw new ChartSpecError('', 'update expects an object');
    const typeChanged = 'type' in partial && partial['type'] !== (this.spec as { type?: unknown }).type;
    // A new type starts from nothing: the partial is the whole spec.
    this.change(typeChanged ? mergeSpec({} as ChartSpec, partial) : mergeSpec(this.spec, partial), typeChanged);
  }

  /** Like `update` with a whole spec instead of a partial (WART-42). */
  private replaceSpec(full: ChartSpec): void {
    this.guard();
    const typeChanged = (full as { type?: unknown }).type !== (this.spec as { type?: unknown }).type;
    this.change(mergeSpec({} as ChartSpec, full), typeChanged);
  }

  private change(next: ChartSpec, typeChanged: boolean): void {
    const def = typeChanged ? chartDefOf(next) : this.def;
    if (!this.built) {
      this.spec = next;
      this.def = def;
      return;
    }
    if (typeChanged) {
      this.rebuild(next, def);
    } else {
      const from = firstAffectedStage(this.spec, next);
      if (from === 'none') {
        this.spec = next;
      } else if (from === 'rebuild') {
        this.rebuild(next, chartDefOf(next));
      } else {
        this.reenter(next, from, true);
      }
    }
    this.notify();
  }

  private setData(seriesId: string, columns: DataInput): void {
    this.guard();
    const where = this.dataPath(seriesId);
    const next = withValue(this.spec, where.path, columns) as ChartSpec;
    if (!this.built) {
      this.spec = next;
      return;
    }
    this.reenter(next, Stage.Ingest, false, new Set([where.text]));
    this.notify();
  }

  /** Where the data of series `id` sits in the spec. */
  private dataPath(id: string): { path: (string | number)[]; text: string } {
    const spec = this.spec as unknown as Record<string, unknown>;
    if (Array.isArray(spec['series'])) {
      const i = spec['series'].findIndex((s: unknown) => isPlainObject(s) && s['id'] === id);
      if (i >= 0) return { path: ['series', i, 'data'], text: `series[${i}].data` };
    } else if (id === 'data' && 'data' in spec) {
      return { path: ['data'], text: 'data' };
    }
    throw new ChartSpecError(`setData("${id}")`, 'unknown series id');
  }

  /**
   * Re-enters the built chart at stage `from` with `next`. Nothing is committed (spec, slots,
   * Rust datasets) unless every step succeeds. `forced` paths are ingested even when unchanged.
   */
  private reenter(next: ChartSpec, from: EntryStage, counted: boolean, forced?: ReadonlySet<string>): void {
    const h = this.h!;
    const plan = planSlots(next, this.slots, forced);
    const sets: DataSetHandle[] = [];
    try {
      for (const i of plan.ingests) {
        sets.push(ingest(this.wasm as unknown as GlueExports, toColumns(i.obj as DataInput, i.path), i.path));
      }
    } catch (err) {
      for (const set of sets) set.free();
      throw err;
    }
    plan.ingests.forEach((i, k) => h.replace_dataset(i.slot, sets[k]!));
    for (const slot of plan.releases) h.release_dataset(slot);
    try {
      if (counted) h.apply_spec(plan.slotted, from);
      else h.apply_spec_uncounted(plan.slotted, from);
    } catch (err) {
      throw asSpecError(err);
    }
    this.slots = plan.table;
    this.spec = next;
    this.drainWarnings();
    this.scheduleRender();
  }

  /**
   * Type change: builds the new chart on a new canvas first; only when that works is the old
   * chart replaced (WebGPU and WebGL2 allow one context per canvas).
   */
  private rebuild(next: ChartSpec, def: ChartDef): void {
    const wasm = this.wasm!;
    const old = this.canvas;
    // The container as it is now; with no size at the moment, the size of the last layout.
    const now = measure(this.container);
    const { w: cssW, h: cssH } = now.w > 0 && now.h > 0 ? now : this.used;
    const dpr = this.effectiveDpr(cssW, cssH);
    const fresh = makeCanvas(old.ownerDocument);
    const make = this.cfg.makeHandleSync ?? this.cfg.makeHandle;
    let h: WasmHandle | undefined;
    let slots: (unknown | null)[];
    try {
      const made = make(wasm, fresh);
      if (made instanceof Promise) throw new Error('wasmchart: this package cannot change the chart type');
      h = made;
      h.set_size(cssW, cssH, dpr);
      slots = this.buildOn(h, next, def);
    } catch (err) {
      h?.free();
      throw err;
    }
    // Success: swap the canvases, retire the old handle's frame and handle, keep the new ones.
    old.parentNode?.insertBefore(fresh, old);
    old.remove();
    cancelPending(this.chart);
    this.h?.free();
    this.h = h;
    this.latest = { w: cssW, h: cssH };
    this.used = { w: cssW, h: cssH, dpr };
    this.canvas = fresh;
    this.slots = slots;
    this.spec = next;
    this.def = def;
    for (const hook of [...this.canvasHooks]) {
      try {
        hook(fresh, old);
      } catch (err) {
        report(err);
      }
    }
    this.drainWarnings();
    this.scheduleRender();
  }

  private notify(): void {
    for (const hook of [...this.specDomHooks]) {
      try {
        hook(this.spec);
      } catch (err) {
        report(err);
      }
    }
  }

  /** Stage 8 for everything this task changed: one render on the next animation frame. */
  private scheduleRender(): void {
    if (!this.destroyed) scheduleFrame(this.chart);
  }

  /** Resolves the `whenRendered` promises when nothing is pending. */
  private settle(): void {
    if (this.loading && !this.destroyed) return;
    if (hasPending(this.chart)) return;
    // Nothing is rendered while the GPU is lost; after a give-up this never resolves (WART-40).
    if (recoveryState() !== 'ok' && !this.destroyed) return;
    const waiting = this.waiters;
    this.waiters = [];
    for (const resolve of waiting) resolve();
  }

  /** After the page's GPU recovered: moves to the new device and draws the built scene once. */
  private recover(): void {
    const h = this.h;
    if (this.destroyed || h === undefined) return;
    try {
      h.gpu_rebind?.();
      if (this.built) {
        cancelPending(this.chart);
        h.render();
      }
    } catch (err) {
      report(err);
    }
    this.settle();
  }

  private destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (let i = this.disposers.length - 1; i >= 0; i--) {
      try {
        this.disposers[i]!();
      } catch (err) {
        report(err);
      }
    }
    cancelPending(this.chart);
    try {
      this.h?.free();
    } catch (err) {
      report(err);
    }
    this.h = undefined;
    this.built = false;
    this.canvas.remove();
    this.slots = [];
    this.disposers.length = 0;
    this.specDomHooks.length = 0;
    this.canvasHooks.length = 0;
    this.settle();
  }

  // --- test hook (X7) -----------------------------------------------------------------------

  private counters(): unknown {
    const read = this.wasm?.['fixture_debug_counters'] as (() => unknown) | undefined;
    if (typeof read !== 'function') throw new Error(TEST_WASM);
    return read();
  }

  private whenRendered(): Promise<void> {
    if (this.destroyed || (!this.loading && !hasPending(this.chart) && recoveryState() === 'ok')) {
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private svg(): string {
    if (this.h === undefined || !this.built) throw new Error('wasmchart: the chart has not been built yet');
    return this.h.to_svg();
  }
}
