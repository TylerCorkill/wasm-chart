# smoke app: esbuild-vanilla

A vanilla TypeScript app built with esbuild (`build.mjs`) and `@wasmchart/esbuild-plugin`. It draws a line and a histogram chart (`src/charts-*.ts`); the smoke spec checks the page and the served wasm.

```sh
pnpm build                                      # from the repo root, once
node scripts/smoke/run.mjs esbuild-vanilla --pkg canvas --charts both --trim on
```

`--pkg canvas|gpu`, `--charts both|line`, `--trim on|off`. The harness packs the packages, copies this app to `.smoke/work/`, installs the tarballs and runs Playwright. See `examples/smoke/README.md`.
