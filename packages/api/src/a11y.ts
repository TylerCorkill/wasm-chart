// Internal (not exported from the packages): the canvas's accessible name (P21, WART-41).
import { getChart } from './registry';
import type { ChartSpec } from './generated/spec';

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The accessible name: spec `ariaLabel`, else `title` (both trimmed; empty or non-string values
 * fall through), else the registered chart's `a11yName`. Returns `previous` (or '') when the
 * type is not registered.
 */
export function computeA11yLabel(spec: ChartSpec, previous?: string): string {
  const s = spec as unknown as Record<string, unknown>;
  const def = getChart(String(s.type));
  if (def === undefined) return previous ?? '';
  return text(s.ariaLabel) || text(s.title) || def.a11yName;
}

/** Sets `role="img"` and the label on a canvas. */
export function labelCanvas(canvas: HTMLCanvasElement, spec: ChartSpec): void {
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', computeA11yLabel(spec, canvas.getAttribute('aria-label') ?? undefined));
}
