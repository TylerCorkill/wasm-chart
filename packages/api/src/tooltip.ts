// The default tooltip (WART-38, P20): one DOM node inside the chart's container, styled through
// an injected stylesheet whose rules have no specificity, so a page's own CSS and the
// `--wasmchart-tooltip-*` custom properties win. Nothing here runs at import (D10).

const STYLE_ID = 'wasmchart-tooltip-style';

const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const STYLE = [
  `:where(.wasmchart-tooltip){background:var(--wasmchart-tooltip-bg,#ffffff);color:var(--wasmchart-tooltip-fg,#1f2328);border:1px solid var(--wasmchart-tooltip-border,#8c959f);padding:4px 8px;font:400 12px ${SANS};white-space:nowrap;z-index:1}`,
  `:where([data-wasmchart-theme=dark] .wasmchart-tooltip){background:var(--wasmchart-tooltip-bg,#0d1117);color:var(--wasmchart-tooltip-fg,#e6edf3);border-color:var(--wasmchart-tooltip-border,#6e7681)}`,
  `:where(.wasmchart-tooltip[hidden]){display:none}`,
  `:where(.wasmchart-tooltip-x){font-weight:600;margin-bottom:2px}`,
  `:where(.wasmchart-tooltip-row){display:flex;align-items:center;gap:6px}`,
  `:where(.wasmchart-tooltip-swatch){display:inline-block;width:8px;height:8px;border-radius:50%}`,
  `:where(.wasmchart-tooltip-value){margin-left:auto;padding-left:12px;font-variant-numeric:tabular-nums}`,
].join('\n');

/** One row of the tooltip. */
export interface TooltipRow {
  /** Swatch colour (a CSS colour); no swatch when absent. */
  color?: string;
  name: string;
  value: string;
}

/** What the tooltip shows. */
export interface TooltipContent {
  x: string;
  rows: TooltipRow[];
}

/** Gap between the anchor point and the tooltip, in CSS px. */
const OFFSET = 12;

/** The tooltip of one chart. */
export class Tooltip {
  private readonly el: HTMLDivElement;

  /**
   * Adds the tooltip to `container`, hidden. When the container is `position: static` it gets an
   * inline `position: relative`, so the tooltip is placed against it; that is not undone.
   */
  constructor(private container: HTMLElement) {
    const doc = container.ownerDocument;
    if (doc.getElementById(STYLE_ID) === null) {
      const style = doc.createElement('style');
      style.id = STYLE_ID;
      style.textContent = STYLE;
      doc.head.appendChild(style);
    }
    const view = doc.defaultView;
    if (view !== null && view.getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }
    const el = doc.createElement('div');
    el.className = 'wasmchart-tooltip';
    el.setAttribute('role', 'tooltip');
    el.hidden = true;
    el.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none';
    container.appendChild(el);
    this.el = el;
  }

  /** Shows `content` next to `anchor`, canvas-relative CSS px. */
  show(content: TooltipContent, anchor: { x: number; y: number }): void {
    const doc = this.el.ownerDocument;
    const x = doc.createElement('div');
    x.className = 'wasmchart-tooltip-x';
    x.textContent = content.x;
    const nodes: HTMLElement[] = [x];
    for (const row of content.rows) {
      const r = doc.createElement('div');
      r.className = 'wasmchart-tooltip-row';
      if (row.color !== undefined) {
        const swatch = doc.createElement('span');
        swatch.className = 'wasmchart-tooltip-swatch';
        swatch.style.background = row.color;
        r.appendChild(swatch);
      }
      const name = doc.createElement('span');
      name.className = 'wasmchart-tooltip-name';
      name.textContent = row.name;
      const value = doc.createElement('span');
      value.className = 'wasmchart-tooltip-value';
      value.textContent = row.value;
      r.append(name, value);
      nodes.push(r);
    }
    this.el.replaceChildren(...nodes);
    this.el.hidden = false;

    const { offsetWidth: w, offsetHeight: h } = this.el;
    const { clientWidth: cw, clientHeight: ch } = this.container;
    let left = anchor.x + OFFSET;
    if (left + w > cw) left = anchor.x - OFFSET - w;
    let top = anchor.y - OFFSET - h;
    if (top < 0) top = anchor.y + OFFSET;
    left = Math.max(0, Math.min(left, cw - w));
    top = Math.max(0, Math.min(top, ch - h));
    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;
  }

  hide(): void {
    this.el.hidden = true;
  }

  /** Removes the node and moves a later one to `container`. The stylesheet stays. */
  remove(): void {
    this.el.remove();
  }

  /** The chart's container changed (a new canvas took the old one's place). */
  moveTo(container: HTMLElement): void {
    if (container === this.container) return;
    this.container = container;
    container.appendChild(this.el);
  }
}
