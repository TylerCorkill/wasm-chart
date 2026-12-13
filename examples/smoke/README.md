# Smoke apps

Tiny real apps built against freshly packed tarballs, so packaging bugs (missing files, a wrong `exports` map, wasm a bundler cannot find) show up before a publish. WART-48 ships `vite-vanilla`, `webpack-vanilla`, `esbuild-vanilla` and `html-cdn`; WART-49 adds the framework apps (below); WART-50 (SSR frameworks) adds more to this folder and reuses everything here.

```sh
pnpm build                       # once: the wasm and every package
node scripts/smoke/run.mjs <app> --pkg canvas|gpu [--charts both|line] [--trim on|off]
```

`--charts` defaults to `both`, `--trim` to `off`. `html-cdn` accepts both flags and ignores them (always both charts, untrimmed). Exit code is Playwright's.

## What `run.mjs` does

1. Calls `scripts/smoke/pack.mjs` when `.smoke/packs/` is empty. `pack.mjs` run directly always rebuilds (`pnpm build`), then `pnpm pack`s every non-private package under `packages/` into `.smoke/packs/` (git-ignored). `SMOKE_SKIP_BUILD=1` packs what is already built (CI does this). Stale tarballs are the developer's concern.
2. Copies `examples/smoke/<app>` to `.smoke/work/<app>-<pkg>-<charts>-<trim>/`, rewrites the string `@wasmchart/canvas` to `@wasmchart/<pkg>` in every file under `src/` and in `index.html`, copies `examples/smoke/shared/spec.ts` to `src/spec.ts`, and diffs the pristine source against the copy: every changed line must carry the specifier, and a `gpu` copy must differ from the source.
3. Writes the copy's `package.json`: only the `@wasmchart/*` entries of `dependencies` become `file:` tarball paths (every `@wasmchart/*` package the app lists; the runtime entry is renamed to `@wasmchart/gpu` for `--pkg gpu`). The committed `package.json` is valid on its own: placeholders `0.0.0` for `@wasmchart/*`, exact-pinned `devDependencies`.
4. `pnpm install --ignore-workspace --no-frozen-lockfile --config.strict-dep-builds=false` (dependency build scripts such as esbuild's are not needed; no lockfile is committed), then `pnpm build`, with `SMOKE_CHARTS`, `SMOKE_TRIM`, `NEXT_TELEMETRY_DISABLED=1`, `NUXT_TELEMETRY_DISABLED=1` and `DO_NOT_TRACK=1` in the environment. stdout and stderr go to the terminal and to `<workdir>/build.log`. `html-cdn` installs nothing: the runtime tarball is extracted to `<workdir>/npm/@wasmchart/<pkg>/`.
5. Starts its own server on a free port, runs `examples/smoke/tests/smoke.spec.ts` through the root Playwright config (project `chromium-webgpu` for gpu, `chromium-webgl2` for canvas, no retries; `SMOKE_GPU_PROJECT=chromium-webgl2` overrides the gpu project, which CI sets because the runner's software WebGPU reads blank canvases), stops the server.

The spec is only registered when `SMOKE_URL` is set, so ordinary `pnpm test:browser` runs skip it. Environment passed to it: `SMOKE_URL`, `SMOKE_APP`, `SMOKE_PKG`, `SMOKE_CHARTS`, `SMOKE_TRIM`, and `SMOKE_WORKDIR` (the absolute work dir, to read `build.log`, `server.log` and the build output).

## App contract

- Per-app settings: an optional `"smoke"` field in the app's `package.json`: `{ "outDir": "dist", "start": null }` (defaults shown). The build is always `pnpm build` in the work dir. With `start` unset, `scripts/smoke/serve.mjs` serves `outDir`; for `html-cdn` it also maps `/npm/@wasmchart/<pkg>/<path>` to the unpacked tarball (jsDelivr's layout), and serves `.wasm` as `application/wasm`. With `start` set (SSR apps), `run.mjs` runs that command with `PORT=<free port>`, waits up to 60 s for HTTP 200 on `/`, writes its stdout and stderr to `<workdir>/server.log` and kills it at the end.
- Sources import from `@wasmchart/canvas` only and `./spec` for the data (`shared/spec.ts`: a line spec and a histogram spec, titled `Smoke`, drawn in 600x300 containers).
- Chart switch: the app's config aliases `./charts` to `src/charts-both.ts` or `src/charts-line.ts` from `SMOKE_CHARTS`.
- Trim switch: the app's bundler config always includes its plugin, with `enabled: process.env.SMOKE_TRIM !== 'off'`.
- Test hook: the app sets `window.__charts = [chart, ...]` (for `<wasm-chart>` apps the spec reads each element's `chart` property instead).
- Favicon: every app ships `<link rel="icon" href="data:,">` (or a static favicon) so the favicon request never 404s.
- Production builds everywhere, with each bundler's default wasm handling (`new URL('canvas.wasm', import.meta.url)` in the glue). Inlined or duplicated wasm is a packaging bug.

## What the spec checks

1. No console errors, no `pageerror`, no failed request (`requestfailed` or a status of 400 or more, unfiltered).
2. Exactly 2 `canvas` elements for `both`, 1 for `line`, each with a non-white pixel within 5 s.
3. Every chart handle is defined and has a `backend` string (`canvas2d` for canvas; `webgpu` or `webgl2` for gpu), recorded as a `backend` annotation.
4. Exactly one `application/wasm` response, checked with `packages/trim/bin/assert-exports.mjs`: with trim on, `line_build` present and `histogram_build` absent for `line`, both present for `both`; with trim off (and `html-cdn`), both present.

## Framework apps (WART-49)

`react19`, `react18`, `vue`, `svelte`, `svelte-prev` (Svelte 4 on Vite 5.4, the newest Vite its plugin supports), `angular` (22) and `angular-prev` (21). Each draws `<wasm-chart id="line">` (and `<wasm-chart id="hist">` when `./charts` exports `hasHist: true`) with the shared `spec.ts`, plus `#update-title`, `#toggle` and `#last-hover`; each README shows its setup line. They take the same `--pkg`, `--charts` and `--trim` flags. The Vite apps use `@wasmchart/vite-plugin`; the Angular apps list `./wasmchart.plugin.mjs` in `angular.json` (`@wasmchart/esbuild-plugin` plus a `./charts` alias; `src/charts.d.ts` types `./charts` for the type checker). Their `./charts` alias and `hasHist` work like the other apps' `./charts` switch.

For these seven apps the spec also: hovers the 6th vertex of the line (found in `chart.toSVG()`) and expects `#last-hover` to read `5`; clicks `#update-title` and expects the canvas `aria-label` to read `Updated`; clicks `#toggle` twice and expects the line element to leave the DOM without a console error and to come back with a new, drawn chart.
