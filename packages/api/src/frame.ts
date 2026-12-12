// One pending animation frame per chart (WART-36, WART-37). Redraws, resize work and deferred
// builds of one task share it. Internal: not exported from the package entry.

/** Queued work: returns `false` when it painted already or found nothing to paint. */
type Work = () => boolean | void;

/** What the chart gives the frame: the paint and the end-of-frame bookkeeping. */
export interface FrameHost {
  paint(): void;
  settle(): void;
}

interface Pending {
  id: number;
  works: Work[];
  /** A plain redraw was asked for: paint even if every work says it has nothing to paint. */
  paint: boolean;
}

const pending = new WeakMap<object, Pending>();

function hostOf(chart: object): FrameHost | undefined {
  const internal = (chart as Record<symbol, { frame?: FrameHost } | undefined>)[Symbol.for('wasmchart.internal')];
  return internal?.frame;
}

/**
 * Asks for one frame for `chart`: its queued `work` callbacks run in order, then the chart is
 * painted once. Without `work` the frame is a plain redraw. At most one frame is pending per
 * chart.
 */
export function scheduleFrame(chart: object, work?: Work): void {
  let entry = pending.get(chart);
  if (entry === undefined) {
    const host = hostOf(chart);
    if (host === undefined) return;
    const fresh: Pending = { id: 0, works: [], paint: false };
    fresh.id = requestAnimationFrame(() => {
      pending.delete(chart);
      let paint = fresh.paint;
      for (const w of fresh.works) {
        try {
          if (w() !== false) paint = true;
        } catch (err) {
          console.error('wasmchart:', err);
        }
      }
      if (paint) host.paint();
      host.settle();
    });
    pending.set(chart, (entry = fresh));
  }
  if (work === undefined) entry.paint = true;
  else entry.works.push(work);
}

/** Drops the pending frame of `chart` and its queued work. */
export function cancelPending(chart: object): void {
  const entry = pending.get(chart);
  if (entry === undefined) return;
  cancelAnimationFrame(entry.id);
  pending.delete(chart);
}

/** Whether a frame is pending for `chart`. */
export function hasPending(chart: object): boolean {
  return pending.has(chart);
}
