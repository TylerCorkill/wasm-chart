import type { Compiler } from 'webpack';

declare class WasmchartPlugin {
  constructor(options?: WasmchartPlugin.Options);
  apply(compiler: Compiler): void;
}

declare namespace WasmchartPlugin {
  interface Options {
    /** `false` makes the plugin do nothing. Default `true`. */
    enabled?: boolean;
    /** Log the kept and removed charts and the gzipped sizes through the webpack logger `wasmchart`. Default `false`. */
    verbose?: boolean;
  }
}

export = WasmchartPlugin;
