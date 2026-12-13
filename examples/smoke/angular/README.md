# smoke app: angular

Angular 22 with `@angular-builders/custom-esbuild` 22 and `@wasmchart/esbuild-plugin`. `<wasm-chart [spec]="spec()" (chart-hover)="onHover($event)">` works as it is: Angular sets `spec` as a property and `(chart-hover)` as an event listener.

```sh
node scripts/smoke/run.mjs angular --pkg canvas --charts both --trim on
```

Setup line: `schemas: [CUSTOM_ELEMENTS_SCHEMA]` on the component; `src/main.ts` imports `@wasmchart/canvas/element`. `angular.json` lists `./wasmchart.plugin.mjs` under `plugins`; it exports the esbuild trimming plugin (`enabled` from `SMOKE_TRIM`) and a small `./charts` alias reading `SMOKE_CHARTS`. The build output is `dist/app/browser` (`smoke.outDir`).
