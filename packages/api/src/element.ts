// The `<wasm-chart>` custom element (WART-42). The class is created lazily, inside
// `defineElement`, so importing this module never touches `HTMLElement` (D10).
import type { DataInput } from './data/columns';
import { ChartSpecError } from './errors';
import type { ChartSpec } from './generated/spec';
import type { Chart } from './handle';
import type { ChartLeaveEvent, ChartPointerEvent } from './events';
import { isPlainObject } from './spec-diff';
import { warnPage } from './warn';

/** The DOM events a `<wasm-chart>` fires; `detail` is the chart handle's event object. */
export interface WasmChartEventMap {
  'chart-hover': CustomEvent<ChartPointerEvent>;
  'chart-leave': CustomEvent<ChartLeaveEvent>;
  'chart-click': CustomEvent<ChartPointerEvent>;
}

/**
 * The `<wasm-chart>` element: a chart as a tag, for plain HTML and every framework. Size it with
 * CSS (it is `display: block`; give it a height) and set `spec` and `data` as JS properties.
 * Define it with `import '@wasmchart/<pkg>/element'` or `defineElement()`.
 */
export interface WasmChartElement extends HTMLElement {
  /**
   * Replaces the whole spec: keys left out return to their defaults. Equal spec = no-op; only the
   * earliest affected stage re-runs. Data is compared by identity: keep the same instance when
   * unchanged, pass a new one for new data, never mutate in place. `null` destroys the chart
   * (remembered `data` is kept). Throws a `ChartSpecError` when the chart rejects the spec,
   * leaving the previous spec in place.
   */
  spec: ChartSpec | null;
  /**
   * Data per series id (a histogram's id is `'data'`), applied with `chart.setData`. Entries
   * accumulate across sets and are kept across spec replacement, unless the new spec carries data
   * for that id. `null` forgets them (the chart keeps what it has). An unknown id on a built chart
   * throws a `ChartSpecError` and changes nothing.
   */
  data: Record<string, DataInput> | null;
  /** The current chart handle; `null` until the element is connected with a spec. */
  readonly chart: Chart | null;
  addEventListener<K extends keyof WasmChartEventMap>(
    type: K,
    listener: (ev: WasmChartEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener<K extends keyof WasmChartEventMap>(
    type: K,
    listener: (ev: WasmChartEventMap[K]) => void,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'wasm-chart': WasmChartElement;
  }
}

/** What a package passes in: its id and its `createChart`. */
export interface ElementConfig {
  pkg: string;
  createChart: (el: HTMLElement, spec: ChartSpec) => Chart;
}

interface Entry {
  /** The package that defined the name; `undefined` for a name defined by someone else. */
  pkg: string | undefined;
  /** W060 was printed for this name. */
  warned: boolean;
}

const INTERNAL = Symbol.for('wasmchart.internal');
const ELEMENTS = Symbol.for('wasmchart.elements');

function names(): Map<string, Entry> {
  const g = globalThis as unknown as Record<symbol, Map<string, Entry> | undefined>;
  return (g[ELEMENTS] ??= new Map());
}

type Obj = Record<string, unknown>;

/** The ids a spec accepts data for: its series ids, or `'data'` for a chart with top-level data. */
function dataIds(spec: ChartSpec): string[] {
  const s = spec as unknown as Obj;
  if (Array.isArray(s['series'])) {
    return s['series'].flatMap((x: unknown) => (isPlainObject(x) && typeof x['id'] === 'string' ? [x['id']] : []));
  }
  return ['data'];
}

/** Series ids that occur once; an id-less or duplicate id is never matched. */
function uniqueIds(series: unknown[]): Map<string, number> {
  const seen = new Map<string, number>();
  const dup = new Set<string>();
  series.forEach((x, i) => {
    if (!isPlainObject(x) || typeof x['id'] !== 'string') return;
    if (seen.has(x['id'])) dup.add(x['id']);
    else seen.set(x['id'], i);
  });
  for (const id of dup) seen.delete(id);
  return seen;
}

/**
 * Applies the remembered data to `spec`: a shallow copy gets the remembered columns, by identity,
 * on every series (or top level) that has none. The caller's spec is never changed. `carried` lists
 * the remembered ids the spec brings data for itself, which win over the remembered ones.
 */
function withRemembered(
  spec: ChartSpec,
  remembered: ReadonlyMap<string, DataInput>,
): { spec: ChartSpec; carried: string[] } {
  const s = spec as unknown as Obj;
  const carried: string[] = [];
  if (remembered.size === 0 || !isPlainObject(s)) return { spec, carried };
  if (Array.isArray(s['series'])) {
    const series = s['series'] as unknown[];
    const copy = series.slice();
    let changed = false;
    for (const [id, i] of uniqueIds(series)) {
      const x = series[i] as Obj;
      if (!remembered.has(id)) continue;
      if (x['data'] === undefined) {
        copy[i] = { ...x, data: remembered.get(id) };
        changed = true;
      } else {
        carried.push(id);
      }
    }
    return { spec: changed ? ({ ...s, series: copy } as unknown as ChartSpec) : spec, carried };
  }
  if (remembered.has('data')) {
    if (s['data'] === undefined) return { spec: { ...s, data: remembered.get('data') } as unknown as ChartSpec, carried };
    carried.push('data');
  }
  return { spec, carried };
}

function makeClass(cfg: ElementConfig): CustomElementConstructor {
  return class extends HTMLElement {
    #spec: ChartSpec | null = null;
    #data: Record<string, DataInput> | null = null;
    readonly #remembered = new Map<string, DataInput>();
    #chart: Chart | null = null;
    #unsubscribe: (() => void)[] = [];

    constructor() {
      super();
      // Properties set before the element was upgraded sit on the instance and hide the
      // accessors: take them off and store them (the chart is made on connect).
      const own = this as unknown as Obj;
      for (const key of ['spec', 'data'] as const) {
        if (!Object.prototype.hasOwnProperty.call(own, key)) continue;
        const value = own[key];
        delete own[key];
        if (key === 'spec') this.#spec = (value ?? null) as ChartSpec | null;
        else this.#remember((value ?? null) as Record<string, DataInput> | null);
      }
    }

    get spec(): ChartSpec | null {
      return this.#spec;
    }

    set spec(value: ChartSpec | null) {
      if (value === null || value === undefined) {
        this.#spec = null;
        this.#destroy();
        return;
      }
      if (!this.isConnected) {
        this.#spec = value;
        return;
      }
      const chart = this.#chart;
      if (chart === null) {
        this.#spec = value;
        this.#create(value);
        return;
      }
      const { spec: full, carried } = withRemembered(value, this.#remembered);
      (chart as unknown as Record<symbol, { replaceSpec(spec: ChartSpec): void }>)[INTERNAL]!.replaceSpec(full);
      this.#spec = value;
      for (const id of carried) this.#remembered.delete(id);
    }

    get data(): Record<string, DataInput> | null {
      return this.#data;
    }

    set data(value: Record<string, DataInput> | null) {
      if (value === null || value === undefined) {
        this.#remember(null);
        return;
      }
      const chart = this.#chart;
      if (chart === null) {
        this.#remember(value);
        return;
      }
      // All ids are checked first, so a bad one changes nothing.
      const known = new Set(this.#spec === null ? [] : dataIds(this.#spec));
      for (const id of Object.keys(value)) {
        if (!known.has(id)) throw new ChartSpecError(`setData("${id}")`, 'unknown series id');
      }
      for (const [id, columns] of Object.entries(value)) {
        chart.setData(id, columns);
        this.#remembered.set(id, columns);
      }
      this.#data = value;
    }

    get chart(): Chart | null {
      return this.#chart;
    }

    connectedCallback(): void {
      if (this.#chart === null && this.#spec !== null) this.#create(this.#spec);
    }

    disconnectedCallback(): void {
      this.#destroy();
    }

    #remember(value: Record<string, DataInput> | null): void {
      if (value === null) {
        this.#remembered.clear();
      } else {
        for (const [id, columns] of Object.entries(value)) this.#remembered.set(id, columns);
      }
      this.#data = value;
    }

    #create(spec: ChartSpec): void {
      const { spec: full, carried } = withRemembered(spec, this.#remembered);
      const chart = cfg.createChart(this, full);
      this.#chart = chart;
      for (const id of carried) this.#remembered.delete(id);
      const fire = <T>(type: keyof WasmChartEventMap) => (detail: T) =>
        this.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: false, detail }));
      this.#unsubscribe = [
        chart.on('hover', fire<ChartPointerEvent>('chart-hover')),
        chart.on('leave', fire<ChartLeaveEvent>('chart-leave')),
        chart.on('click', fire<ChartPointerEvent>('chart-click')),
      ];
    }

    #destroy(): void {
      const chart = this.#chart;
      if (chart === null) return;
      this.#chart = null;
      for (const off of this.#unsubscribe) off();
      this.#unsubscribe = [];
      chart.destroy();
    }
  };
}

function addStyle(name: string): void {
  const head = document.head;
  if (!head) return;
  for (const el of Array.from(head.querySelectorAll('style[data-wasmchart-element]'))) {
    if (el.getAttribute('data-wasmchart-element') === name) return;
  }
  const style = document.createElement('style');
  style.setAttribute('data-wasmchart-element', name);
  style.textContent = `:where(${name}){display:block;position:relative}`;
  head.appendChild(style);
}

/**
 * Defines the `<wasm-chart>` element for a package (X1, D22). A no-op without `customElements`
 * (a server). A name already defined by the same package is left alone; one defined by anything
 * else is skipped with warning W060, once per name.
 */
export function defineElementFor(cfg: ElementConfig, name = 'wasm-chart'): void {
  if (typeof customElements === 'undefined' || typeof HTMLElement === 'undefined') return;
  const map = names();
  let entry = map.get(name);
  if (entry === undefined && customElements.get(name) !== undefined) {
    map.set(name, (entry = { pkg: undefined, warned: false }));
  }
  if (entry === undefined) {
    customElements.define(name, makeClass(cfg));
    map.set(name, { pkg: cfg.pkg, warned: false });
    if (typeof document !== 'undefined') addStyle(name);
    return;
  }
  if (entry.pkg === cfg.pkg || entry.warned) return;
  if (
    warnPage(
      'W060',
      `${name} is already defined (is another wasmchart package loaded?). Use defineElement("other-name") to register under another tag.`,
    )
  ) {
    entry.warned = true;
  }
}
