# Spike: rewriting wasm references in a Next.js Turbopack build (WART-55)

**Result: renaming the wasm after `next build` works, and a plain string replace is enough.** Turbopack puts the wasm in `.next/static/media/`, names it `canvas.<hash>.wasm`, and the only files that mention that name are two JS chunks. Moving the file to a new name and replacing the old name in those two chunks gives a build that `next start` serves, that Chromium loads, and that draws the chart. No file stores a length, SRI hash or checksum of the wasm.

**One finding changes WART-43 and WART-47** (question 6): the string `wasmchart:chart:line` (X4) does **not** survive in the client chunk. The marker is built at run time from a template, so the scan WART-43 specifies finds nothing in a real Turbopack bundle. It also finds nothing in the unminified `packages/canvas/dist/index.js` or in an esbuild `--minify` bundle of it. See question 6 and the recommendation.

Reproduce with `pnpm build:wasm && bash spikes/turbopack-trim/run.sh` (also installs Chromium for Playwright). CI: `.github/workflows/spike-turbopack-trim.yml`, run with `gh workflow run spike-turbopack-trim.yml`. Run link: [run 48975122529](https://github.com/TylerCorkill/wasm-chart/actions/runs/48975122529) on `main` (ubuntu-latest), passed.

## Setup

- `spikes/turbopack-trim/`: pnpm workspace member `@wasmchart-spikes/turbopack-trim` (private, no scripts). App Router; `page.tsx` is a statically prerendered server component that renders the client component `app/chart.tsx`. That component imports `@wasmchart/canvas` with its **default loader**, and in `useEffect` calls `register(line)` and `createChart` into `<div id="chart">` (640×400, light theme, a 10-point line). `next.config.mjs` sets only `transpilePackages: ['@wasmchart/canvas']`. No `packages/*` code was changed.
- The default loader worked without any config or workaround. `transpilePackages` was **not** needed for the build to work; it is kept because the ticket allows it (not tested without it).
- `run.sh`: frozen install, `@wasmchart/canvas` build, Chromium install, `next build --turbopack`, `rewrite.mjs`, `next start -p 3055`, `check.mjs`, then a grep for the old name.
- `rewrite.mjs`: finds the wasm with a glob over `.next` (outside `.next/cache`), appends a custom section (so the bytes change), names the new file `canvas.<first 8 hex of the SHA-256 of the new bytes>.wasm`, deletes the old file, prints an inventory of every file mentioning the old name, and replaces the name in text files (`.js .mjs .cjs .json .html .rsc .txt .map`, `.nft.json` included, outside `.next/cache`). It writes `rewrite-result.json` (git-ignored).
- `check.mjs`: headless Chromium (Playwright API, not a spec); records requests, polls the canvas for a non-`#ffffff` pixel every 100 ms for 10 s, then fetches the old and new URLs.

| | |
|---|---|
| Next.js | 16.5.0 (Turbopack). 16.5.1 was published 2026-12-07, under the 7-day rule (C4), so the newest release at least 7 days old is 16.5.0 |
| React / React DOM | 19.3.1 (the Next.js build added `@types/react` 19.3.3 as a dev dependency; pinned exactly in `package.json`) |
| Playwright / Chromium | 1.65.2 / 159.0.8154.6 |
| Node | v26.13.1 (CI: `.nvmrc`, 24) |
| Machine | macOS 27.2.1, arm64 |

Local macOS findings are the authoritative ones; the CI run is evidence that the script also completes on Linux.

## Results of `run.sh` (local macOS)

```
PASS: build (next build --turbopack)
PASS: rewrite (wasm moved, references rewritten)
PASS: next start (port 3055)
PASS: chart draws
PASS: new name requested (wasm requests: http://localhost:3055/_next/static/media/canvas.1b867e7d.wasm)
PASS: old name not requested
headers: /_next/static/media/canvas.1rytq1peoshu1.wasm -> 404 cache-control: private, no-cache, no-store, max-age=0, must-revalidate
headers: /_next/static/media/canvas.1b867e7d.wasm -> 200 cache-control: public, max-age=31536000, immutable content-type: application/wasm etag: W/"38eb7-..."
PASS: old URL 404 from next start (status 404)
PASS: new URL 200 from next start (status 200)
PASS: no file under .next (outside the excluded paths) contains the old name
```

## Answers

### 1. Where the wasm lands and how its name is formed

- One wasm, in the **client static output only**: `.next/static/media/canvas.1rytq1peoshu1.wasm` (233,101 bytes, byte-identical to `packages/canvas/dist/canvas.wasm`). Nothing under `.next/server/` is a wasm file.
- The name is `<basename>.<hash>.wasm`. The hash segment (`1rytq1peoshu1`) is 13 lowercase base-36-style characters computed by Turbopack, not a hex digest. It was the same across clean builds of unchanged inputs, so it is a content hash.
- The URL it is served at is `/_next/static/media/canvas.1rytq1peoshu1.wasm`. With the default loader (`new URL('./canvas.wasm', import.meta.url)`) Turbopack treats the file as an asset and emits it under `static/media`, with the basename `canvas` taken from the source file name.
- So the hash segment is separable: split the basename on `.` into `canvas`, `<hash>`, `wasm`, and replace the middle part. No `-<8hex>` fallback was needed.

### 2. Every file that references the wasm name

Found by grepping the bytes of every file under `.next` (167 files, binary files, source maps and `.next/cache` included), after a clean `next build --turbopack`. Exactly two files contain `canvas.1rytq1peoshu1.wasm`, and they also contain the bare hash `1rytq1peoshu1`; no other file contains the hash alone.

| File | Type | Reference |
|---|---|---|
| `.next/static/chunks/2bdg01bc4ww9m.js` | client chunk | `a.q("/_next/static/media/canvas.1rytq1peoshu1.wasm")` |
| `.next/server/chunks/ssr/packages_canvas_dist_canvas_wasm_07ghu4f2lmz5h._.js` | server chunk | `a.v("/_next/static/media/canvas.1rytq1peoshu1.wasm"+(globalThis.NEXT_CLIENT_ASSET_SUFFIX\|\|""))` |

The files that name the wasm's *module* but not its file name, so a rewrite does not need to touch them:

- `.next/server/app/page.js.nft.json` lists the server chunk `packages_canvas_dist_canvas_wasm_07ghu4f2lmz5h._.js` (the chunk's name comes from the source path, not from the wasm's hash).
- The prerendered `.next/server/app/index.html`, `index.rsc`, `index.segments/**` and the client reference manifest list only chunk files (`_next/static/chunks/2bdg01bc4ww9m.js`, ...), never the wasm.
- Source maps, `.nft.json` traces, `build-manifest.json`, `app-path-routes-manifest.json`, `prerender-manifest.json`, `required-server-files.json`: no occurrence of the wasm name or its hash.
- `.next/cache` (about 16 MB: `cache/turbopack`, `cache/.tsbuildinfo`): no occurrence.

After a rewrite, the chunks keep their old file names although their content changed (Turbopack names a chunk from its pre-rewrite content). See risks.

### 3. Does the server bundle include or reference the wasm?

It references it by URL only: the server chunk is a stub that exports the asset's URL string (`a.v("/_next/static/media/..." + suffix)`). The wasm bytes are not in the server bundle, and no wasm file is under `.next/server/`. With the import in a `'use client'` component (and the library's `import` of the wasm being a plain `new URL(..., import.meta.url)`), `next build` prerendered the page and `next start` served it without crashing, so the import is server-safe (D10).

### 4. Is a plain string replace enough? Checksums, lengths, SRI

Yes. `grep -rl 233101` (the wasm's size) finds nothing; the only occurrences of `integrity` are in React's generic preload code in the client chunks and in `.next/cache/.tsbuildinfo`; the manifests inspected (listed in question 2) hold no hash, size or SRI value for the wasm; no `<script>` or `<link>` for it exists in the HTML. After the rewrite, `next start` (run with `.next/cache` present) served the new URL with `200`, `application/wasm`, and the browser instantiated the module. The `ETag` is computed by `next start` from the file at serve time, not stored in the build.

The chunk file names are content hashes of the pre-rewrite content and are not verified at run time; the rewritten chunk loads fine under its old name.

### 5. Caching

- `next start`: `/_next/static/**` gets `Cache-Control: public, max-age=31536000, immutable`; the new wasm URL returned `200`, `content-type: application/wasm`, a weak `ETag`. The old URL returned `404` with `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate`, so a stale old URL is never served after a rename.
- Written argument for a CDN: the new URL is new (its hash segment is the first 8 hex of the SHA-256 of the *final* bytes), so an `immutable` copy cached at the old name can't be returned for it, and it is never cached under a name that points at different bytes. The chunk that refers to the wasm (`2bdg01bc4ww9m.js`) is also marked `immutable` but keeps its **old name** after the rewrite. That is safe as long as every deploy runs the whole pipeline (`next build`, then trim and rewrite) and deploys the result: a given chunk name always comes with the same final bytes. It is not safe to deploy both the plain and the trimmed output of the same Next build under one CDN prefix. A rebuild over a rewritten `.next` (cache present) regenerates the original names (checked: the wasm and the chunk came back with `1rytq1peoshu1`), so the rewrite must run after every `next build`.

### 6. Do the chart markers survive in Turbopack's minified client chunks?

**No, not as the string WART-43 scans for.** The client chunk (`2bdg01bc4ww9m.js`, minified) contains:

```js
Object.freeze({type:a,getBuild:b,a11yName:d,marker:`wasmchart:chart:${a}`})}("line",a=>a.line_build,{a11yName:"Line c...
```

`defineChart` was inlined, but the marker stays a template literal with a variable, and `"line"` is a separate argument. `/wasmchart:chart:([a-z0-9_]+)/g` matches nothing in this bundle (the character after `chart:` is `$`). The same holds for `packages/canvas/dist/index.js` (`marker: \`wasmchart:chart:${type}\``) and for an esbuild `--minify` bundle of it. So the marker contract in X4 only holds if the bundler happens to fold the template, which neither Turbopack nor esbuild did.

What does survive: the property access `a=>a.line_build` (wasm-bindgen export names are not mangled). It appears only when the chart module was kept, so it is as tree-shake-faithful as the marker was meant to be.

### 7. Version-specific notes

- Next.js 16.5.0, Turbopack for `next build` (`--turbopack` is the explicit flag; `--webpack` is the other). Output layout, the `static/media` location and the `a.q(...)`/`a.v(...)` asset-URL helpers are Turbopack implementation details of this version; WART-47's tests should pin the Next.js version and fail loudly when the layout differs.
- `next build` rewrote the spike's `tsconfig.json` (added `.next/dev/types/**/*.ts` to `include`) and installed `@types/react`; both are committed.
- `next build` regenerates `next-env.d.ts` (git-ignored).
- The page was statically prerendered; server-import safety was judged by the build and `next start` not crashing, as specified.

### 8. Recommendation for WART-47

**Rewrite algorithm** (what `rewrite.mjs` does, and what WART-47 should do per wasm file):
1. Glob `**/*.wasm` under the given directory, excluding `cache/`. Treat only `canvas*` and `gpu*` basenames as ours.
2. Trim the file, then name it `<prefix>.<first 8 hex of SHA-256 of the trimmed bytes>.wasm` in the same directory (replace the hash segment; if there is none, insert `-<8hex>` before `.wasm`), write it, delete the old file.
3. Walk the text files and replace the old basename with the new one. Scanning `.js .mjs .cjs .json .html .rsc .txt .map` (including `.nft.json`) outside `.next/cache` is sufficient for this build: today only `static/chunks/*.js` and `server/chunks/ssr/*.js` match, but scanning all of `.next/static` and `.next/server` costs little and covers other layouts (for example RSC payloads when a chart is in the initial HTML).
4. Verify: no file outside the excluded paths contains the old name; the new file exists; the old one doesn't.

**Excluded paths:** `.next/cache/` (Turbopack's persistent cache, about 16 MB, never served; it did not contain the name anyway). Do not follow symlinks.

**Detecting used charts (affects WART-43 and WART-47):** do not scan for the literal `wasmchart:chart:<type>`. Either of these works with the current library code:
- scan the client chunks for `[.]<type>_build\b` property accesses (what `getBuild` returns; survives minification), or
- change `defineChart`/chart modules so the literal is in the bundle, for example each chart module passing `marker: 'wasmchart:chart:line'` as a string literal, and re-check with a Turbopack and an esbuild minified bundle.

This is a change to WART-28's X4 contract or to WART-43's `findUsedCharts`, so WART-43 and WART-47 need re-grooming.

**Risks:**
- Chunk names do not change when their content does. Always rewrite after `next build`, never deploy two variants under one CDN prefix, and prefer a fresh `.next` over incremental builds.
- Turbopack's layout (`static/media`, `a.q`/`a.v`) is version-specific: pin the Next.js version in tests.
- Only one wasm was present because only `@wasmchart/canvas` was imported. An app with both packages gets two wasm files with different hash segments; the glob handles that, but it was not run here.
- Apps with `basePath` or `assetPrefix` were not tested; the replace is on the basename, so it should be unaffected.
- The name appeared only in JS chunks here. A layout that puts it in an `.rsc` or `.html` payload was not seen, but the scan covers those extensions.
