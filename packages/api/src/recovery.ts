// Internal (WART-40): the page-global list of live charts and the GPU loss state. The gpu package
// drives it (`@wasmchart/gpu`'s `recovery.ts`); `ChartHandle` reads it, so a chart draws nothing
// while the page is recovering and its `whenRendered()` waits for the recovery draw.

/** What recovery needs from a chart. */
export interface Recoverable {
  /** Draws the chart's built scene again on the page's new device. */
  recover(): void;
}

/** `ok`: draw as usual. `lost`: a loss is being recovered. `gaveUp`: it could not be, for good. */
export type RecoveryState = 'ok' | 'lost' | 'gaveUp';

let state: RecoveryState = 'ok';
const live = new Set<Recoverable>();

/** The page's GPU recovery state. Always `ok` for `@wasmchart/canvas`. */
export function recoveryState(): RecoveryState {
  return state;
}

/** Set by the gpu package only. */
export function setRecoveryState(next: RecoveryState): void {
  state = next;
}

/** Adds a chart to the page's list; returns the function that removes it (`destroy`). */
export function trackChart(chart: Recoverable): () => void {
  live.add(chart);
  return () => {
    live.delete(chart);
  };
}

/** Every chart that has not been destroyed, in creation order. */
export function liveCharts(): Recoverable[] {
  return [...live];
}
