import { anchorTransform, fontCss, rgba, roleClass } from './styles';

/** A text mark of the scene (WART-16 `Mark::Text`, camelCase JSON, X17) without its `kind`. */
export interface Label {
  /** CSS px, chart top-left origin. */
  at: { x: number; y: number };
  text: string;
  font: { family: string; size: number; weight: number; italic: boolean };
  anchor: { h: 'start' | 'middle' | 'end'; v: 'top' | 'middle' | 'bottom' };
  /** Channels 0-255. */
  color: { r: number; g: number; b: number; a: number };
  /** Degrees, clockwise-positive, about `at`. */
  rotateDeg: number;
  role: 'title' | 'axisTitle' | 'tickLabel' | 'legend' | 'other';
}

interface Entry {
  span: HTMLSpanElement;
  label: Label | null;
}

const valid = (l: Label): boolean =>
  Number.isFinite(l.at.x) && Number.isFinite(l.at.y) && Number.isFinite(l.rotateDeg) && l.font.size > 0;

const sameFont = (a: Label['font'], b: Label['font']): boolean =>
  a.family === b.family && a.size === b.size && a.weight === b.weight && a.italic === b.italic;

const sameColor = (a: Label['color'], b: Label['color']): boolean =>
  a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;

/**
 * The DOM label layer shared by `@wasmchart/canvas` and `@wasmchart/gpu`: titles and tick labels
 * are absolutely positioned `span`s over the canvas, so they use the page's fonts and stay crisp.
 *
 * It appends one `div.wc-labels` to `host` (made `position: relative` if it was static). Each
 * label is a `span.wc-label.wc-label--{role}`, role in kebab case: `title`, `axis-title`,
 * `tick-label`, `legend`, `other`. These class names are public CSS hooks. The origin of label
 * coordinates is the top-left of the host's padding box.
 *
 * `document` is only touched inside the constructor, so importing this module is server-safe.
 */
export class LabelLayer {
  private container: HTMLDivElement | null;
  private entries: Entry[] = [];

  constructor(host: HTMLElement) {
    const doc = host.ownerDocument;
    const view = doc.defaultView;
    const pos = view ? view.getComputedStyle(host).position : '';
    if (pos === 'static' || pos === '') host.style.position = 'relative';
    const div = doc.createElement('div');
    div.className = 'wc-labels';
    const s = div.style;
    s.position = 'absolute';
    s.inset = '0';
    s.pointerEvents = 'none';
    s.overflow = 'hidden';
    host.appendChild(div);
    this.container = div;
  }

  /** Makes the spans match `labels`: reuses spans by index, writes only changed properties. */
  update(labels: Label[]): void {
    const container = this.container;
    if (!container) return;
    const doc = container.ownerDocument;
    while (this.entries.length > labels.length) this.entries.pop()!.span.remove();
    for (let i = 0; i < labels.length; i++) {
      let entry = this.entries[i];
      if (!entry) {
        const span = doc.createElement('span');
        span.style.position = 'absolute';
        span.style.whiteSpace = 'pre';
        span.style.transformOrigin = '0 0';
        container.appendChild(span);
        entry = { span, label: null };
        this.entries.push(entry);
      }
      apply(entry, labels[i]!);
    }
  }

  /** Removes the container. Idempotent; `update` afterwards does nothing. */
  destroy(): void {
    this.container?.remove();
    this.container = null;
    this.entries = [];
  }
}

function apply(entry: Entry, next: Label): void {
  const { span } = entry;
  const prev = entry.label;
  const s = span.style;
  if (!prev || prev.role !== next.role) span.className = roleClass(next.role);
  if (!prev || prev.at.x !== next.at.x || prev.at.y !== next.at.y) {
    s.left = `${next.at.x}px`;
    s.top = `${next.at.y}px`;
  }
  if (!prev || prev.anchor.h !== next.anchor.h || prev.anchor.v !== next.anchor.v || prev.rotateDeg !== next.rotateDeg) {
    s.transform = anchorTransform(next.anchor, next.rotateDeg);
  }
  if (!prev || !sameFont(prev.font, next.font)) {
    s.font = fontCss(next.font);
    s.lineHeight = '1';
  }
  if (!prev || !sameColor(prev.color, next.color)) s.color = rgba(next.color);
  if (!prev || prev.text !== next.text) span.textContent = next.text;
  s.display = valid(next) ? '' : 'none';
  // Deep copy: callers may mutate their labels between updates.
  entry.label = {
    ...next,
    at: { ...next.at },
    font: { ...next.font },
    anchor: { ...next.anchor },
    color: { ...next.color },
  };
}
