# smoke app: angular-prev

Angular 21 (the previous major) with `@angular-builders/custom-esbuild` 21 and `@wasmchart/esbuild-plugin`. Same app as `angular`.

```sh
node scripts/smoke/run.mjs angular-prev --pkg canvas --charts both --trim on
```

Setup line: `schemas: [CUSTOM_ELEMENTS_SCHEMA]` on the component; `src/main.ts` imports `@wasmchart/canvas/element`. `angular.json` lists `./wasmchart.plugin.mjs` under `plugins`; it exports the esbuild trimming plugin (`enabled` from `SMOKE_TRIM`) and a small `./charts` alias reading `SMOKE_CHARTS`. The build output is `dist/app/browser` (`smoke.outDir`).
