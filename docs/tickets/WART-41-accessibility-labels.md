---
id: WART-41
title: Add accessibility labels
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-41
depends-on: [WART-10, WART-12, WART-20, WART-23, WART-27, WART-28, WART-30, WART-34, WART-36, WART-38, WART-56]
---

## Why
A canvas is invisible to screen readers. Without a role and a name, a chart fails basic accessibility checks and gives assistive-technology users nothing. Done when every chart's canvas has `role="img"` and an accessible name, and axe reports no violations on chart pages.

## Scope
**In scope**
- `packages/api/src/create-chart.ts` (WART-28's `createChart`): set `role="img"` and `aria-label` on the canvas right after it is created.
- An entry in WART-36's `onSpecDomChange` hook list (called after every successful `update`, `replaceSpec` and `setData`, whatever the stage, including `'rebuild'`; WART-36 round 2) that recomputes the label from the merged spec, and an entry in WART-36's `onCanvasReplaced` hook list that sets `role` and `aria-label` on the new canvas after a type change.
- An internal helper `computeA11yLabel(spec: ChartSpec, previous?: string): string` in `packages/api/src/a11y.ts`, not exported from the package entry (no public API).
- Axe tests with `@axe-core/playwright` (new devDependency of `packages/conformance`, pinned exactly per C4, no caret) in `packages/conformance/tests/a11y.spec.ts`, using one test page `packages/conformance/tests/pages/a11y.html` served by WART-56's fixture-page Vite server.
- `docs/a11y.md`: how the accessible name is chosen (WART-53 links it).

**Out of scope**
- The `ariaLabel` spec field: WART-12 owns it (`CommonSpec::aria_label()`); no Rust change here (X2).
- Data tables, long descriptions, keyboard navigation of points (not in the plan).
- Host-element attributes on `<wasm-chart>`: a user-set `aria-label` on the host is ignored; only the canvas is labelled (WART-42 inherits this).
- `aria-describedby`/live regions for the tooltip.

## Behaviour
- The canvas gets `role="img"` and `aria-label` (via `setAttribute`, no length limit or sanitisation), chosen in order (P21):
  1. spec `ariaLabel`, trimmed, if non-empty;
  2. else spec `title`, trimmed, if non-empty;
  3. else the chart's generated name from the registry, `getChart(type).a11yName` (WART-28; `"Line chart"` from WART-30, `"Histogram"` from WART-34).
- Set in `createChart` right after the canvas exists, using `spec.type`, with plain `setAttribute`. `role="img"` is set once per canvas. The stored label is the trimmed string. If `createChart` throws synchronously (registry error), no canvas and no label exist.
- After every successful `update` (any stage, including `'none'` and `'rebuild'`), `replaceSpec` and `setData`, WART-36 calls the `onSpecDomChange` hooks with the merged spec; this ticket's hook recomputes the label with the same order. Empty or whitespace values fall through. (author, round 2; WART-36's hook contract was changed to say this)
- Type change (`'rebuild'`): WART-36 builds the new chart on a new canvas. This ticket's `onCanvasReplaced` hook sets `role="img"` and the label on the new canvas, and the label is recomputed from the new spec, so the fallback becomes the new type's `a11yName` (e.g. `'Histogram'`). (junior default, round 2)
- Non-string values: a `title` or `ariaLabel` that is not a string at runtime (e.g. `null`, which WART-36's merge keeps, or a number from untyped JS) is treated as absent and falls through; `.trim()` is only called on strings. If `getChart(type)` returns nothing when the hook runs, the previous label is kept and nothing throws. (junior default, round 2)
- The DOM label layer's spans stay readable (no `aria-hidden`), as the plan says; the title is read twice (canvas name and title span), which is accepted. (junior default)
- The tooltip keeps WART-38's `role="tooltip"`.
- The canvas is not recreated by a backend switch (X9) or by resize; the only replacement is WART-36's type change, handled above. `destroy` removes the canvas.
- Same in both packages and all backends (DOM only).

## API
No new public functions. Uses the `ariaLabel?: string` field WART-12 already defines. The internal `computeA11yLabel(spec, previous?)` returns the label by the order above (returns `previous` if the registry has no entry for `spec.type`). Not breaking. No trimming impact.

## Acceptance criteria
- [ ] Playwright: line chart with `title: 'p95 latency'` → canvas `role="img"`, `aria-label="p95 latency"`.
- [ ] Playwright: `ariaLabel: 'Latency by service'` with a title → `'Latency by service'`.
- [ ] Playwright: `update({ title: 'New' })` → `'New'`; `update({ ariaLabel: '  ' })` falls through to the title; `update({ title: undefined })` with no `ariaLabel` → `'Line chart'`.
- [ ] Playwright: untitled line → `'Line chart'`; untitled histogram → `'Histogram'`.
- [ ] Vitest: with WART-28's dummy chart registered, `computeA11yLabel({ type: 'dummy' })` is `'Dummy chart'` (registry path); `title: null` and `title: 42` fall through to the generated name; an unregistered type returns the `previous` argument.
- [ ] Playwright: `update({ type: 'histogram', data: { values } })` on an untitled line chart → the new canvas has `role="img"` and `aria-label="Histogram"`.
- [ ] Playwright + axe: zero violations with tags `wcag2a, wcag2aa, wcag21a, wcag21aa`, scoped to the chart container (`.include()`), on test pages with `lang`, `<title>` and `<main>`, light theme, for a line chart and a histogram, with the tooltip shown and hidden, for both packages.
- [ ] Runs in `chromium-webgpu` and `chromium-webgl2` (T1); the spec is browser-agnostic for WART-51.

## Testing
Test page: one HTML file `packages/conformance/tests/pages/a11y.html` (with `lang="en"`, `<title>`, `<main>`), served by WART-56's fixture-page Vite server, reading query params `?chart=line|histogram&pkg=canvas|gpu`. The "tooltip shown" case hovers the centre of the plot area with `page.mouse.move` and waits for the tooltip node to be visible before running axe. (junior default, round 2)

Playwright specs in `packages/conformance/tests/` through the root config (T1), parametrised over package; public API and test wasm on the X15 fixture page (WART-56: `packages/conformance/page/`, whose Vite `resolve.alias` maps each package's glue to `packages/conformance/wasm/<pkg>.test.js`; the page then calls `init({ wasm: <url of <pkg>.test.wasm> })`; a release glue is never paired with a test wasm) (X7, X15); fixtures from `tests/fixtures/gen.ts` (X11). Vitest in `packages/api/tests/` (X12).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] `docs/a11y.md` written: a short page covering the name order (`ariaLabel` → `title` → generated name), that the title is read twice, and that a host `aria-label` on `<wasm-chart>` is ignored. No required length. WART-53 links it at `docs/a11y.md`.
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu`, mentioning the accessible-name order (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Which browsers? → A: D5 baseline; CI per T1 and WART-51 (repo: docs/decisions.md D5, T1)
- Q: What is the accessible name? → A: `ariaLabel`, else title, else the generated name (repo: docs/decisions.md P21)
- Q: Who owns `ariaLabel`? → A: WART-12; no Rust change here (repo: docs/decisions.md X2)
- Q: Where and when is the label set? → A: in `createChart` right after the canvas is created (author)
- Q: `update` edge cases? → A: recompute from the merged spec, trimmed; empty falls through (author)
- Q: What if axe colour contrast fails on theme colours? → A: adjust the WART-20 token minimally in this PR and note it in the PR description (junior default, confirmed by author)
- Q: Axe scope and pages? → A: WCAG 2.0/2.1 A+AA tags, scoped to the chart container, test pages with lang/title/main, light theme (junior default)
- Q: Duplicate reading of the title? → A: accepted, no `aria-hidden` (junior default)
- Q: Host `aria-label`, canvas recreation, destroy cleanup, input limits? → A: host ignored; canvas never recreated; removed on destroy; `setAttribute`, no limits (junior default)
- Q: Warnings? → A: none; W110–W119 reserved (repo: docs/decisions.md X1)
- Q: Changeset? → A: one `minor` naming canvas and gpu (repo: docs/decisions.md X12)
- Q: Where does the test wasm come from? → A: WART-56's `pnpm build:wasm:test` / CI `test-wasm` artifact (repo: docs/decisions.md X15)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: When does the label hook run? → A: after every successful `update`/`replaceSpec`/`setData`, any stage including `'rebuild'`; WART-36's contract edited to say so (author, round 2)
- Q: Type change? → A: recompute on rebuild with the new type's `a11yName`; set `role`/label on WART-36's new canvas via `onCanvasReplaced` (junior default, round 2)
- Q: Non-string `title`/`ariaLabel`, missing registry entry? → A: non-strings treated as absent; missing entry keeps the previous label, no throw (junior default, round 2)
- Q: Test page shape and showing the tooltip? → A: one HTML page with query params; hover the plot centre (junior default, round 2)
- Q: `@axe-core/playwright` version? → A: devDependency of `packages/conformance`, pinned exactly (C4), no caret (author, round 2)
- Q: Axe violation caused by another ticket's markup (e.g. WART-23)? → A: fix minimally in place in this PR and note it in the PR description; never disable rules (junior default, round 2)
- Q: `docs/a11y.md` content? → A: short page: name order, title read twice, host `aria-label` ignored (junior default, round 2)
- Q: Unit-test seam for the dummy chart? → A: internal `computeA11yLabel` helper, not exported from the package (junior default, round 2)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Plan "MVP charts · Shared": "Canvas gets role="img" and an aria-label from the title".

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: who adds `ariaLabel` → X2 (WART-12)
- B2: dependencies and order → T2
- B3: where the name is applied → author: in `createChart`
- B4: `update` edge cases → author
- B5: axe scope → junior default (X14)
- B6: `role=img` vs the label layer → junior default (X14)
- C1: dummy chart → junior default (X14)
- C2: container attributes → junior default (X14)
- C3: canvas recreation → junior default (X14)
- C4: cleanup on destroy → junior default (X14)
- C5: docs note location → junior default (X14)
- C6: changeset → X12
- C7: WART-51 additions → T1
- C8: label length and sanitising → junior default (X14)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: label hook runs after every successful update → author override; WART-36's file edited so its `onSpecDomChange` contract says so
- B2: type change recomputes with the new type's name, on WART-36's new canvas → junior default
- B3: non-strings treated as absent; missing registry entry keeps the previous label → junior default
- C1: one query-param test page; tooltip shown by hovering the plot centre → junior default
- C2: `@axe-core/playwright` pinned exactly (C4), devDependency of `packages/conformance` → author override (not a caret range)
- C3: fix other tickets' markup minimally, never disable rules → junior default
- C4: `docs/a11y.md` content → junior default
- C5: internal `computeA11yLabel` helper → junior default
- Assumptions made explicit: plain `setAttribute`, trimmed label stored, shared `packages/api` code, no Rust change, one `minor` changeset

### Round 3: READY
