// Internal (not exported from the packages): what each package tells the shared code about
// itself, registered once by its `index.ts` at import (WART-39).
import type { InitOptions } from './loader';

/** What a package registers. Every hook has a no-op default. */
export interface Hooks {
  /** `handle.ts` calls it once per chart, when the chart's backend first becomes known. */
  onAcquired(): void;
  /** The package's `isSupported()` probe. */
  probe(): Promise<boolean>;
  /**
   * The synchronous part of `init({ gpu })`: validates, stores, warns. Throws to reject `init`.
   * May return a step to run after the engine has loaded.
   */
  initGpu(gpu: InitOptions['gpu']): (() => Promise<void>) | void;
}

const noop = (): void => undefined;

export const hooks: Hooks = {
  onAcquired: noop,
  probe: async () => true,
  initGpu: noop,
};

/** Called once by each package's `index.ts`. */
export function registerHooks(registered: Partial<Hooks>): void {
  Object.assign(hooks, registered);
}
