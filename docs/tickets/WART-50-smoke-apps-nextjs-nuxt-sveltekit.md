---
id: WART-50
title: "Smoke apps: Next.js (webpack and Turbopack), Nuxt and SvelteKit"
status: ready
groomed: 2026-12-11, 5 rounds
tracker: https://linear.app/theboiler/issue/WART-50
depends-on: [WART-3, WART-4, WART-5, WART-10, WART-28, WART-30, WART-34, WART-39, WART-42, WART-43, WART-44, WART-45, WART-47, WART-48, WART-49, WART-55]
---

## Why
Server-rendering frameworks import modules on the server, where `window` and `document` do not exist. The MVP promises a server-safe import (D10) and charts that draw after hydration, plus trimming in each of these stacks. Done when Next.js (both bundlers), Nuxt and SvelteKit apps build, server-render without errors, draw both charts after hydration, and ship trimmed wasm.

## Scope
**In scope**
- Six apps under `examples/smoke/`, each a separate directory (shared component files copied, only config and versions differ), run through the WART-48 harness with the same axes:
  - `next-webpack`: Next.js App Router built with webpack (the pinned version's documented flag, e.g. `next build --webpack`); `@wasmchart/webpack-plugin` added in `next.config.mjs` `webpack(config, { isServer })` with `enabled` from the WART-48 trim switch.
  - `next-turbopack`: built with Turbopack; `"build": "next build --turbopack && node smoke-trim.mjs"` (the pinned version's Turbopack flag; no `postbuild` hook, so nothing depends on pnpm's pre/post-script setting; author, round 3). `smoke-trim.mjs`, unless `SMOKE_TRIM=off`, first lists the wasm files under `.next` (at WART-55's locations) and writes their names as a JSON array to `.next-smoke-pretrim.json` in the work dir (outside `.next`), then runs `wasmchart trim .next` (`@wasmchart/cli`, WART-47). The app's `package.json` lists `@wasmchart/cli`, so WART-48's `run.mjs` installs its tarball. (junior default, round 2)
  - `nuxt` / `nuxt-prev` (latest Nuxt major and the one before): `vite: { plugins: [wasmchart({ enabled: process.env.SMOKE_TRIM !== 'off' })] }` (`import wasmchart from '@wasmchart/vite-plugin'`), `vue.compilerOptions.isCustomElement: tag => tag === 'wasm-chart'`. (enabled: author, round 3)
  - `sveltekit` / `sveltekit-prev` (latest SvelteKit major and the one before): `wasmchart({ enabled: process.env.SMOKE_TRIM !== 'off' })` in `vite.config.ts`, `@sveltejs/adapter-node`. (enabled: author, round 3)
  - **Install scripts** (author, round 3): each app's `package.json` sets `pnpm.onlyBuiltDependencies` to exactly the dependencies whose install scripts that app's build needs (e.g. `esbuild`, `sharp`, `@parcel/watcher`), found on the first local install; nothing else. pnpm is the version WART-3 pins.
- **Source layout:** every file that imports `@wasmchart/*`, and `charts-*.ts`, lives under `src/` (Next `src/app/`, Nuxt `srcDir: 'src'`, SvelteKit's default `src/`), so WART-48's unchanged specifier rewrite and diff check cover them. App directories: `examples/smoke/{next-webpack,next-turbopack,nuxt,nuxt-prev,sveltekit,sveltekit-prev}`; `shared/spec.ts` is copied in by `run.mjs` as in WART-49. Every app ships `<link rel="icon" href="data:,">` (or a static favicon) so nothing 404s (WART-48 check 1). (junior default, round 2)
- **Markup:** every app server-renders the `<wasm-chart id="line">` (and `id="hist"` for `both`) elements directly in the route template (no `<ClientOnly>`). Only the spec/data assignment happens on the client (`'use client'` + `useEffect`; `onMounted`; `onMount`), so the server and client markup match and no hydration mismatch occurs. Same fixed specs as WART-49 (`examples/smoke/shared/spec.ts`, using the export names that file defines, WART-48).
- **`./charts` on the server** (author, round 4): `charts-*.ts` stays as in WART-48/49 and **is imported on the server** too (the route needs `hasHist` to render `#hist`), so its top-level `register(…)` runs during SSR. `register()` must be server-safe: a pure JS registry with no `window`, DOM or wasm access, which follows from D10. If it crashes on the server, that is a library bug fixed in this PR under D12, not worked around in the app.
- **Assignment code** (author, round 4): copied verbatim from WART-49's React 18 ref snippet (`examples/smoke/react18/README.md`: `useRef` + `useEffect` setting `el.spec`, with cleanup), used as-is in the Next `'use client'` child; Nuxt (`onMounted`) and SvelteKit (`onMount`) do the same `el.spec = <spec>` assignment on the element ref. The element creates `el.chart` once a spec is set (WART-42).
- **Shared files across majors** (junior default, round 4): the route component files are written in the subset valid on both majors (Svelte: no runes, `onMount` only; Nuxt: no 4-only defaults relied on) so they are byte-identical across `-prev` and latest; a per-app variant file is allowed only if that proves impossible, explained in the PR. "Latest" and "previous" majors are whatever they are when work starts, recorded in the PR (the Notes' numbers are examples).
- **Server import:** the route's server code imports `@wasmchart/canvas` and `@wasmchart/canvas/element` at module top level and renders `data-server-import="<typeof isSupported>"` on a wrapper element, so the import cannot be tree-shaken away. Files: Next `src/app/page.tsx` (server component; the chart elements sit in a `'use client'` child); Nuxt `<script setup>` of `src/pages/index.vue`; SvelteKit a module-level import in `src/routes/+page.svelte`. (junior default, round 2)
- **Chart switch:** the WART-48 alias, set in each framework's bundler config (Next: webpack `resolve.alias` and `turbopack.resolveAlias`; Nuxt/SvelteKit: Vite `resolve.alias`).
- **Harness settings** (WART-48 per-app `smoke` field): `start` = `next start`, `node .output/server/index.mjs`, `node build`, each taking `PORT`.
- The `smoke` CI matrix gains the 48 runs below (pnpm store cached), one matrix job per run, `fail-fast: false`, 20-minute timeout each, as in WART-48; all count toward WART-48's `smoke-gate`. (junior default, round 2)
- Charts: no `window.__charts`; the spec uses WART-48's fallback `[...document.querySelectorAll('wasm-chart')].map(e => e.chart)` and waits for every `e.chart` to be set within check 2's 5 s window. (junior default, round 2)
- Versions (D21, C4), pinned exactly: Next.js current major only (exactly the version WART-55 pinned and WART-47 uses), Nuxt and SvelteKit latest + previous major ("previous" = the highest release of the previous major). **Every** direct dependency in each app's `package.json` is pinned exactly; companion packages (React/react-dom for Next; Vue and `vue-router` for Nuxt; Svelte, `@sveltejs/vite-plugin-svelte`, `@sveltejs/adapter-node` and Vite for SvelteKit) use the versions the framework's own starter template or peer range names for that major, each the latest release at least 7 days old (C4). Nuxt's Vite is the one Nuxt brings. (junior default, round 3) A `-prev` app is dropped only if `@wasmchart/vite-plugin` cannot work with the Vite version that major requires; the PR says why (D12). (junior default, round 3)
- `next.config.mjs` may set `transpilePackages: ['@wasmchart/canvas', '@wasmchart/gpu']` only if the build needs it; if added, the app README and the PR say so. No other Next option beyond the plugin, the alias and the build flag. (junior default, round 3)
- No hydration-detail flags (e.g. `__VUE_PROD_HYDRATION_MISMATCH_DETAILS__`) are set: production defaults; checks 1 and 3 are the hydration guard. (junior default, round 3) If a framework needs a newer Node than WART-3's, those matrix entries set it and the PR says so.

**Out of scope**
- Server-side SVG rendering (D10).
- Astro; deploy-platform specifics (Vercel, Netlify); Firefox/WebKit (WART-51).

## Behaviour
Checks per run, in addition to WART-48 checks 1–5 (console errors include hydration warnings; no filtering). All checks run in `smoke.spec.ts`, reading files from `SMOKE_WORKDIR` (WART-48 round 2): `server.log`, `build.log`, `.next/` and `.next-smoke-pretrim.json`. The build env disables Next/Nuxt telemetry (WART-48 round 2). `PORT` is honoured by `next start`, Nitro and adapter-node; Next's `output` stays at its default.
1. The app runs in production mode via its `start` command; the server's stdout+stderr for the whole run go to `server.log`.
2. A plain HTTP GET of `/` (no JS) returns 200, its HTML contains `<wasm-chart` and `data-server-import="function"`. In the spec's `afterAll` (so the whole run, including hydration-time requests, is covered), `server.log` contains none of `ReferenceError`, `window is not defined`, `document is not defined`. (afterAll: junior default, round 3)
3. After hydration in Chromium, the charts draw (non-`#ffffff` pixel).
4. Trimmed `line` builds: the wasm the browser requested has no `histogram_build`. `next-turbopack` with trim on: no in-scope file under `.next` (WART-47's rule: everything except `cache/`) contains any name listed in `.next-smoke-pretrim.json`. Trim off runs no trim and skips that check.
5. `next-webpack`: the build log has no line containing `[wasmchart]`; if a wasm exists under `.next/server`, it still has both `_build` exports (the plugin skips server compilers, WART-45).
6. `next-webpack`/`next-turbopack`: the build log contains the pinned Next version's exact bundler banner (e.g. `(Turbopack)` / `(webpack)`, as observed on the first local build and written into the spec as constants), and the `next-webpack` log contains no `(Turbopack)` banner, so the two apps cannot silently build the same way. (junior default, round 3)

## API
No public API change.

## Acceptance criteria
- [ ] `run.mjs` exits 0 for 6 apps × {canvas,gpu} × {both,line} × {trim on,off} (48 runs) in the CI `smoke` job (fewer only for a `-prev` app dropped as in Scope).
- [ ] Checks 2 and 3 pass for every app and both packages.
- [ ] `server.log` contains no error from module evaluation (no stack trace or `Error` line from importing `@wasmchart/*` or `./charts`, including `register()` running on the server) for every app. (author, round 4)
- [ ] Trimmed `line` builds ship no `histogram_build` for all six apps and both packages.
- [ ] Checks 5 and 6 pass.

## Testing
WART-48 harness, Playwright through the root config (T1) on the project WART-48 picks per package, in the `smoke` job.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Each app's `README.md` (3–10 lines) gives the setup lines (plugin config or postbuild, isCustomElement, client-only assignment)
- [ ] No changeset (examples only; X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Must charts render on the server? → A: no; importing on the server must be safe, charts draw after hydration (repo: docs/decisions.md D10)
- Q: Which package do examples use? → A: `@wasmchart/canvas`; gpu run swaps the specifier (repo: docs/decisions.md D8)
- Q: How does Next.js with Turbopack trim? → A: `wasmchart trim .next` after `next build` (repo: docs/decisions.md D13; plan); the smoke app chains it in `build` (round 3)
- Q: Which framework versions? → A: Next.js current major only; Nuxt and SvelteKit latest + previous, pinned (repo: docs/decisions.md D21, C4)
- Q: SvelteKit adapter? → A: `@sveltejs/adapter-node` (author)
- Q: SSR markup? → A: render `<wasm-chart>` on the server; set the spec on the client (author)
- Q: Harness extension, chart switch, server-import proof, hydration warnings, server logs, ports? → A: as in Scope/Behaviour (junior default)
- Q: Check for the untrimmed Next server build? → A: no `[wasmchart]` build-log line; server wasm, if any, keeps both exports (junior default)
- Q: Dropping an unworkable previous major? → A: drop it and explain in the PR (junior default; repo: docs/decisions.md D12)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: Where do checks get the work dir, build log and server log? → A: WART-48's `run.mjs` tees `build.log` and passes `SMOKE_WORKDIR`; checks run in the spec (junior default, round 2; WART-48 edited)
- Q: Who records the pre-trim wasm name? → A: `smoke-trim.mjs` writes `.next-smoke-pretrim.json` before trimming (junior default, round 2)
- Q: Source layout vs the specifier rewrite? → A: everything under `src/`; harness unchanged (junior default, round 2)
- Q: Favicon 404s? → A: every app ships a favicon; no filtering (junior default, round 2; rule added to WART-48)
- Q: WART-55 dependency and Next version? → A: WART-55 added; WART-55/WART-47's pinned Next.js (author, round 2)
- Q: Installing `@wasmchart/cli`? → A: listed in the app's `package.json`; `run.mjs` replaces every `@wasmchart/*` entry (junior default, round 2; WART-48 edited)
- Q: Telemetry? → A: disabled via env in the harness build (junior default, round 2)
- Q: `window.__charts`? → A: not set; spec uses the element fallback and waits for `e.chart` (junior default, round 2)
- Q: Which file holds the server import? → A: Next `page.tsx`, Nuxt `pages/index.vue` `<script setup>`, SvelteKit `+page.svelte` (junior default, round 2)
- Q: CI structure? → A: one matrix job per run, 20 min each, under `smoke-gate` (junior default, round 2)
- Q: How does the Turbopack trim run; install scripts? → A: `"build": "next build --turbopack && node smoke-trim.mjs"`; `pnpm.onlyBuiltDependencies` per app as needed (author, round 3)
- Q: Companion package versions? → A: every direct dependency pinned; starter/peer versions for the major, latest ≥ 7 days; drop `-prev` only on Vite-plugin incompatibility (junior default, round 3)
- Q: `enabled` for the Vite plugin in Nuxt/SvelteKit? → A: yes, `enabled: process.env.SMOKE_TRIM !== 'off'` (author, round 3)
- Q: Bundler banner match? → A: the pinned version's exact banner; no Turbopack banner in the webpack log (junior default, round 3)
- Q: When is `server.log` read? → A: in `afterAll` (junior default, round 3)
- Q: `transpilePackages`? → A: only if needed, documented (junior default, round 3)
- Q: Hydration-detail flags? → A: none (junior default, round 3)
- Q: Is `./charts` evaluated on the server? → A: yes; `register()` must be server-safe per D10; a crash is a library bug fixed here (author, round 4)
- Q: How is the spec assigned? → A: WART-49's React 18 ref snippet verbatim; `el.spec =` in `onMounted`/`onMount` (author, round 4)
- Q: Shared files across Svelte/Nuxt majors? → A: common subset, byte-identical; variant only if impossible (junior default, round 4)
- Q: Which majors are "latest"? → A: those current at start, recorded in the PR (junior default, round 4)
- Q: If WART-47/55 are negative? → A: not started (dependencies unmerged); otherwise block per D12 (junior default, round 4)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- If WART-47 or WART-55 turns out negative, they stay unmerged and this ticket does not start; if it arises anyway, block per D12 (round 4).
- Assumed (round 4): gpu runs pass on the WebGL2 fallback in CI, as in WART-48; banner constants come from the first local build; no lockfiles committed (WART-48); `onlyBuiltDependencies` lists found on the first local install.
- Assumed: `isSupported` is a sync function exported by both packages; latest Nuxt is 4 (with `srcDir: 'src'` set explicitly) and previous is 3; latest SvelteKit is 2, previous 1; `charts-*.ts` follow WART-49 (register charts, export `hasHist`, `#hist` only when true); if Turbopack's `resolveAlias` cannot alias a relative path, use the simplest working form and say so in the PR; trim-off `next-turbopack` skips only the pre-trim-name check, WART-48 check 4 still runs; SSR-build handling is WART-44's; Playwright and Node versions from WART-3/WART-10.
- Plan "Front ends" row "Next.js, Nuxt, SvelteKit".

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: SSR markup → author: SSR-render `<wasm-chart>`, set the spec on the client
- B2: which apps in criterion 3 → junior default (X14)
- B3: harness extension → junior default (X14) (as WART-48's `smoke` field)
- B4: chart switch in SSR frameworks → junior default (X14) (WART-48 alias)
- B5: untrimmed Next server build → junior default (X14)
- B6: hydration warnings → junior default (X14)
- B7: server logs and import proof → junior default (X14)
- C1: separate directories → junior default (X14)
- C2: previous majors that don't work → D21, C4; junior default (X14); D12
- C3: Next bundler flags → junior default (X14)
- C4: trim off for Turbopack → junior default (X14)
- C5: ports → junior default (X14)
- C6: CI cost → junior default (X14)
- C7: gpu exposure on SSR pages → junior default (X14)
- C8: Node version → junior default (X14)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: `build.log` and `SMOKE_WORKDIR` from `run.mjs`; checks in the spec → junior default; contract written into WART-48's file
- B2: `smoke-trim.mjs` writes `.next-smoke-pretrim.json` → junior default
- B3: all wasmchart-importing files under `src/` → junior default
- B4: every app ships a favicon, no filtering → junior default; rule written into WART-48
- C1: WART-55 added to depends-on; Next.js version from WART-55/WART-47 → author override
- C2: `@wasmchart/cli` installed via the app's `@wasmchart/*` deps → junior default (WART-48 edited)
- C3: telemetry disabled → junior default
- C4: element fallback instead of `window.__charts` → junior default
- C5: server-import file per framework → junior default
- C6: one job per run, 20 min → junior default
- Assumptions made explicit: app directory names; `PORT` honoured; dropped `-prev` app means fewer runs; `isSupported` exported from both roots; default Next `output`

### Round 3
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: `"build": "next build --turbopack && node smoke-trim.mjs"`; `pnpm.onlyBuiltDependencies` per app → author
- B2: pin every direct dependency per starter/peer ranges; drop `-prev` only on Vite-plugin incompatibility → author (guess)
- C1: `enabled: process.env.SMOKE_TRIM !== 'off'` → author
- C2: exact banner match → junior default
- C3: `server.log` read in `afterAll` → junior default
- C4: `transpilePackages` only if needed → junior default
- C5: no hydration flags → junior default
- Assumptions made explicit in Notes

### Round 4
Verdict: NOT READY. Folded:
- B1: option (a): `./charts` imported on the server; `register()` must be server-safe (D10); new criterion on `server.log` module-evaluation errors → author
- B2: WART-49's assignment code copied verbatim → author
- C1: common-subset shared files → junior default
- C2: latest majors at start time → junior default
- C3: negative spike → don't start / block per D12 → junior default
- Assumptions made explicit in Notes

### Round 5: READY
