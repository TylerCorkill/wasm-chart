# smoke app: webpack-vanilla

A vanilla TypeScript app built with webpack 5 (`ts-loader`, `transpileOnly`) and `@wasmchart/webpack-plugin`. It draws a line and a histogram chart (`src/charts-*.ts`); the smoke spec checks the page and the served wasm.

```sh
pnpm build                                      # from the repo root, once
node scripts/smoke/run.mjs webpack-vanilla --pkg canvas --charts both --trim on
```

`--pkg canvas|gpu`, `--charts both|line`, `--trim on|off`. The harness packs the packages, copies this app to `.smoke/work/`, installs the tarballs and runs Playwright. See `examples/smoke/README.md`.
