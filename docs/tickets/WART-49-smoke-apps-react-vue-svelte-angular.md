---
id: WART-49
title: "Smoke apps: React 19, React 18, Vue, Svelte and Angular"
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-49
depends-on: [WART-3, WART-4, WART-5, WART-10, WART-28, WART-30, WART-34, WART-38, WART-39, WART-41, WART-42, WART-43, WART-44, WART-46, WART-48]
---

## Why
The MVP claims the `<wasm-chart>` element covers every major framework without wrappers. That claim needs proof per framework, including the React 18 case that needs a ref. Done when one tiny app per framework, built against packed packages, draws both charts and receives chart events, and React 18's ref pattern is documented.

## Scope
**In scope**
- Seven apps under `examples/smoke/`, each a separate directory (no shared source switch), run through the WART-48 harness with the same axes (`--pkg`, `--charts`, `--trim`):
  - `react19` (Vite + `@vitejs/plugin-react`): `<wasm-chart spec={spec} onchart-hover={…} />`.
  - `react18` (Vite + the `@vitejs/plugin-react` major that supports React 18): `useRef` + `useEffect` set `el.spec` and `addEventListener('chart-hover', …)`, with cleanup on unmount and a second effect for spec changes.
  - `vue` (Vue 3 + Vite): `<wasm-chart :spec="spec" @chart-hover="…" />`, `compilerOptions.isCustomElement: tag => tag === 'wasm-chart'`.
  - `svelte` (Svelte latest major + Vite): `<wasm-chart spec={spec} onchart-hover={…} />`.
  - `svelte-prev` (previous Svelte major): same app adapted to that major's syntax (e.g. `on:chart-hover`, no runes), on the **newest Vite its `@sveltejs/vite-plugin-svelte` supports**, with `@wasmchart/vite-plugin`'s peer warning silenced via `pnpm.peerDependencyRules` if that Vite is outside WART-44's range. Recorded in the app README.
  - `angular` and `angular-prev` (latest Angular major and the one before, each with the matching `@angular-builders/custom-esbuild` major): `<wasm-chart [spec]="spec" (chart-hover)="…">` with `CUSTOM_ELEMENTS_SCHEMA`; trimmed by `@wasmchart/esbuild-plugin` listed in `angular.json` `plugins` via a `wasmchart.plugin.mjs` that reads `SMOKE_TRIM` (WART-48 trim switch). `smoke.outDir` set to Angular's browser output dir (WART-48 per-app settings).
  - React, Vue and Svelte apps trim with `@wasmchart/vite-plugin` using WART-48's trim switch.
- Each app imports `@wasmchart/canvas/element` and registers charts from the WART-48 chart switch module (`./charts` → `charts-both.ts` or `charts-line.ts` by `SMOKE_CHARTS`). That module also exports `const hasHist: boolean` (`true` in `charts-both.ts`, `false` in `charts-line.ts`); each app renders `#hist` only when `hasHist` is true. (junior default, round 2)
- Chart-switch wiring: React, Vue and Svelte apps alias `./charts` in `vite.config.ts` as WART-48 does. The Angular apps put a small esbuild `onResolve` plugin for `./charts`, reading `SMOKE_CHARTS`, in the same `wasmchart.plugin.mjs` that exports the plugin list (the esbuild trimming plugin plus this alias plugin). (junior default, round 2)
- Dependencies: per WART-48 round 2, `run.mjs` replaces only the `@wasmchart/*` entries with `file:` tarballs; the app's pinned framework, Vite, plugin and TypeScript dependencies stay as committed. For the Angular apps, the "own bundler plugin" is `@wasmchart/esbuild-plugin`. (junior default, round 2)
- Typechecking: Angular's `ng build` typechecks, so its shim and `CUSTOM_ELEMENTS_SCHEMA` setup must pass; React, Vue and Svelte apps add no typecheck step (the shims are demonstrative). (junior default, round 2)
- **Shared fixed spec** `examples/smoke/shared/spec.ts` (copied into each work dir by `run.mjs`): a line spec with 10 points `x = 0..9`, fixed `y`, title `Smoke`; a histogram spec with fixed `values`. Elements are 600×300 via CSS.
- **Shared DOM hooks** in every framework app: `<wasm-chart id="line">`, `<wasm-chart id="hist">` (`both` only), `<button id="update-title">` (sets the line spec's `title` to `Updated` through framework state), `<button id="toggle">` (removes, then on a second click re-adds, the line element through framework state), `<output id="last-hover">` (initial text `-`, then the last `chart-hover` `detail.index`).
- **Typing:** apps are TypeScript; each has a small local `.d.ts` shim declaring `wasm-chart` for its framework (React `JSX.IntrinsicElements`, Vue `GlobalComponents`, Svelte `svelte/elements`). No package changes. The shim is shown in the app README.
- `examples/smoke/react18/README.md` contains the ref snippet (one component, ≤ 30 lines inside the code fence, with cleanup and spec update), used verbatim by the app, for WART-53.
- The WART-48 `smoke` CI matrix gains the 56 runs below. If an Angular major needs a newer Node than WART-3's, the `smoke` job's matrix entries for it set that `node-version` and the PR says so.

**Out of scope**
- `@wasmchart/react` and other wrappers (D14).
- Next.js, Nuxt, SvelteKit (WART-50); Firefox/WebKit (WART-51).
- Update/toggle checks on the histogram.

## Behaviour
Playwright: `examples/smoke/tests/smoke.spec.ts` gains a framework group that runs when `SMOKE_APP` is one of the seven names above:
1. WART-48 checks 1–5.
2. The spec gets `#line`'s `chart.toSVG()` (WART-39), finds the series path (the first `<path>` with `fill="none"` and `stroke` equal to the first series colour `#0072B2`, WART-31), parses its `d` as `M x y L x y …` and takes the 6th coordinate pair (index 5). SVG user units are CSS px with the origin at the canvas's top-left (WART-39), so it hovers with `page.mouse.move(box.x + x, box.y + y)` where `box = await canvas.boundingBox()`, then `await expect(page.locator('#last-hover')).toHaveText('5')` (default 5 s timeout). Nearest-x hit testing (WART-38) returns index 5 at that vertex (X10: the original row), and the tooltip has `pointer-events:none`. (junior default, round 2)
3. Clicking `#update-title` makes the canvas `aria-label` inside `#line` read `Updated` (P21, WART-41).
4. Clicking `#toggle` removes `#line` from the DOM with no console error; clicking again re-adds it, it gets a new chart and draws (non-`#ffffff` pixel). The single-wasm-response check (WART-48 check 4) applies to the initial load only.
`el.chart` is read after the element's first render; the canvas and its `aria-label` are in the element's light DOM (WART-41, WART-42). The shared `spec.ts` is imported as `./spec` after `run.mjs` copies it; it contains no package specifier.

Hydration does not apply (client-only apps).

If a latest framework major's builder or plugin does not support the Vite or esbuild versions WART-44/46 target, D12's simplest-option rule applies (`pnpm.peerDependencyRules`, or pin an older compatible tool), recorded in the PR; a run is never skipped, including trim runs. If an app needs a different Node (newer or older) than WART-3's, its matrix entries set that `node-version` and the PR says so. (junior default, round 2)

Framework versions (D21, C4), all pinned exactly on the day work starts: React 19 and React 18; Vue 3 latest; Svelte latest and previous major; Angular latest and previous major. Vite: latest major, except `svelte-prev` as above.

## API
No public API change.

## Acceptance criteria
- [ ] `run.mjs` exits 0 for all 7 apps × {canvas,gpu} × {both,line} × {trim on,off} (56 runs) in CI.
- [ ] Trimmed `line` builds ship no `histogram_build` (all 7 apps, both packages; WART-48 check 4).
- [ ] Framework checks 2–4 pass in every app.
- [ ] `examples/smoke/react18/README.md` contains the snippet the app uses (≤ 30 lines in the fence): an excerpt of the `WasmChartReact18` component file, checked by review (no automated check).

## Testing
Playwright via the WART-48 harness through the root config (T1), in the `smoke` CI job.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Each app has a `README.md` (3–10 lines): run command plus its setup line (isCustomElement, CUSTOM_ELEMENTS_SCHEMA, ref, shim)
- [ ] No changeset (examples only; X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Framework wrappers? → A: not in the MVP; the element covers frameworks (repo: docs/decisions.md D14)
- Q: Which package do examples use? → A: `@wasmchart/canvas`; gpu run swaps the specifier (repo: docs/decisions.md D8)
- Q: Which framework versions? → A: latest major plus the one before, pinned (repo: docs/decisions.md D21, C4)
- Q: Vue previous major? → A: none; D21 names Vue 3 only (author)
- Q: How does Angular trim? → A: esbuild plugin via `@angular-builders/custom-esbuild` (author, from plan)
- Q: Vite for `svelte-prev`? → A: the newest Vite its plugin supports (author)
- Q: Data, hover target, DOM hooks? → A: shared fixed spec; ids `#update-title`, `#toggle`, `#line`, `#hist`, `#last-hover` (author)
- Q: Previous-major apps? → A: separate directories (author)
- Q: Custom-element typing? → A: local `.d.ts` shims; no package change (author)
- Q: Hover assertion method; toggle semantics; framework group selection; snippet scope; Node bump; CI layout? → A: as in Scope/Behaviour (junior default)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: How is the 6th vertex found in `toSVG()`? → A: first `fill="none"` path with the series colour; 6th `d` pair; CSS px from the canvas top-left; `toHaveText('5')` (junior default, round 2)
- Q: Chart switch in Angular? → A: esbuild `onResolve` alias in `wasmchart.plugin.mjs`, reading `SMOKE_CHARTS` (junior default, round 2)
- Q: `#hist` in `line` builds? → A: `./charts` exports `hasHist`; apps render `#hist` only when true (junior default, round 2)
- Q: Which dependencies does `run.mjs` replace? → A: only `@wasmchart/*`; esbuild plugin is Angular's own plugin (junior default, round 2)
- Q: Typechecking? → A: Angular typechecks; others don't add a step (junior default, round 2)
- Q: Verbatim React 18 snippet check? → A: review only (junior default, round 2)
- Q: `svelte-prev`/`angular-prev` and Node? → A: same rewrite and `outDir` rules; any needed Node version set per matrix entry and noted (junior default, round 2)
- Q: Framework/tool incompatibility? → A: D12 simplest option, never skip a run (junior default, round 2)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Plan "Front ends" table rows React, Vue 3, Svelte, Angular.

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: Vite for `svelte-prev` → author: newest Vite its plugin supports
- B2: fixed data and hover target → author: shared fixed spec; method junior default (X14)
- B3: DOM hooks → author: `#update-title`, `#toggle`, `#line`, `#hist`, `#last-hover`
- B4: reading `chart.backend` → junior default (X14)
- B5: previous-major apps → author: separate directories
- B6: custom-element typing → author: local `.d.ts` shims
- C1: trim switch per app → WART-48 harness
- C2: framework group selection → junior default (X14)
- C3: React 18 snippet scope → junior default (X14)
- C4: versions and Node → D21, C4; junior default (X14)
- C5: README content → junior default (X14)
- C6: CI cost → junior default (X14)
- C7: histogram checks → junior default (X14)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: series path and vertex lookup in `toSVG()` → junior default
- B2: Angular chart switch via an esbuild `onResolve` alias in `wasmchart.plugin.mjs` → junior default
- B3: `hasHist` export controls `#hist` → junior default
- C1: only `@wasmchart/*` deps replaced → junior default (matches WART-48 round 2)
- C2: Angular typechecks; others don't → junior default
- C3: snippet checked by review → junior default
- C4: prev apps follow the same rules; Node override either way → junior default
- C5: D12 simplest option, never skip → junior default
- Assumptions made explicit: `el.chart` after first render; `detail.index` is the original row; toggled element gets a new chart; light-DOM canvas; `./spec` import; no changeset

### Round 3: READY
