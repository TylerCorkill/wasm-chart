// The `test` every conformance spec imports (WART-51). It adds an automatic fixture that records, for
// each test, which backend drew its charts, as `{ type: 'backend', description }` annotations (the shape
// WART-27 uses): `canvas2d`, `webgpu` or `webgl2`. The report shows them per test and project.
import { test as base } from '@playwright/test';

const KEY = 'wasmchart.testCharts';
const WAIT_MS = 2000;

/** Runs in the page: waits (bounded) for each live chart's first frame, then reads `chart.backend`. */
function readBackends(waitMs: number): Promise<(string | null)[]> {
  const list = (globalThis as Record<symbol, unknown>)[Symbol.for('wasmchart.testCharts')];
  if (!Array.isArray(list)) return Promise.resolve([]);
  return Promise.all(
    list.map(async (chart: Record<symbol, unknown> & { backend: string | null }) => {
      const hook = chart[Symbol.for('wasmchart.test')] as { whenRendered?: () => Promise<void> } | undefined;
      // Given-up GPU recovery never resolves `whenRendered`, so it is raced against a timer.
      await Promise.race([hook?.whenRendered?.().catch(() => {}), new Promise((r) => setTimeout(r, waitMs))]);
      return chart.backend ?? null;
    }),
  );
}

export const test = base.extend<{ recordBackends: void }>({
  recordBackends: [
    async ({ context }, use, testInfo) => {
      await context.addInitScript((key) => {
        (globalThis as Record<symbol, unknown>)[Symbol.for(key)] = [];
      }, KEY);
      await use();
      // The fixture never fails a test: any page error just means nothing is recorded for that page.
      const seen = new Set<string>(testInfo.annotations.filter((a) => a.type === 'backend').map((a) => a.description ?? ''));
      for (const page of context.pages()) {
        let backends: (string | null)[] = [];
        try {
          backends = await page.evaluate(readBackends, WAIT_MS);
        } catch {
          continue;
        }
        for (const backend of backends) {
          if (backend === null) {
            if (!seen.has('missing')) {
              seen.add('missing');
              testInfo.annotations.push({ type: 'backend-missing', description: 'unknown' });
            }
          } else if (!seen.has(backend)) {
            seen.add(backend);
            testInfo.annotations.push({ type: 'backend', description: backend });
          }
        }
      }
    },
    { auto: true },
  ],
});

// Everything else (`expect`, types) passes through; the local `test` wins over the star export.
export * from '@playwright/test';
