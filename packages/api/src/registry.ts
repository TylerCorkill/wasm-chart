import type { ChartDef } from './define-chart';

const charts = new Map<string, ChartDef>();

/**
 * Makes chart types available to `createChart`. Only registered types can be created; the
 * lookup happens when `createChart` is called, so a later `register` does not affect a chart
 * that already exists. Registering the same object twice does nothing; a different object with
 * the same `type` replaces the earlier one.
 */
export function register(...defs: ChartDef[]): void {
  for (const def of defs) charts.set(def.type, def);
}

/** The chart registered under `type`. Internal: not exported from the packages' entry points. */
export function getChart(type: string): ChartDef | undefined {
  return charts.get(type);
}
