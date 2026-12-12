---
id: WART-55
title: "Spike: rewriting wasm references in a Next.js Turbopack build"
status: ready
groomed: 2026-12-11, 4 rounds
tracker: https://linear.app/theboiler/issue/WART-55
depends-on: [WART-4, WART-5, WART-8, WART-28, WART-30]
---

## Why
Turbopack has no hook for rewriting output files, so trimming for Next.js with Turbopack must happen after `next build` (WART-47). We don't know how Turbopack names, places and references the wasm, or whether renaming it after the build is safe. This spike finds out before WART-47 is built. Done when a written report and a reproducible script show a rename + reference rewrite that serves correctly — or document why it can't (a documented negative finding is a successful spike, C8).

**Start condition:** all `depends-on` tickets merged; if not, wait and mark the ticket blocked in Linear (C9). No stubs.

## Scope
**In scope**
- `spikes/turbopack-trim/` as a pnpm workspace member (add `spikes/*` to `pnpm-workspace.yaml`; lockfile committed, C3). One `package.json` (`"name": "@wasmchart-spikes/turbopack-trim"`, `"private": true`, no `build`, `test` or `lint` scripts, so root `pnpm -r` runs, changesets and CI skip it) with exact pins (C4) of `next` (latest release of the current major, D21), `react`, `react-dom`, `@playwright/test`, and `"@wasmchart/canvas": "workspace:*"`.
- `tsconfig.json` committed; `next-env.d.ts` git-ignored. Root lint and `tsc` skip `spikes/` (add `spikes` to their ignore lists if needed, noted in the PR). (junior default, round 2)
- The app (App Router) in `spikes/turbopack-trim/app/`: `page.tsx` is a server component, statically prerendered by default (no `force-dynamic`), rendering one client component that imports `@wasmchart/canvas` with its **default loader**, and in `useEffect` calls `register(line)` and `createChart` into a 640×400 `<div id="chart">` with a hard-coded spec: `{ type: 'line', series: [{ id: 'a', data: { x: [0,1,2,3,4,5,6,7,8,9], y: [3,1,4,1,5,9,2,6,5,3] } }] }`, default light theme. (junior default, round 2) `next.config` may at most set `transpilePackages: ['@wasmchart/canvas']`. No changes to any `packages/*` code. If the wasm doesn't load that way, record it as a finding.
- `spikes/turbopack-trim/run.sh`: assumes `pnpm build:wasm` has run. Steps: `pnpm install --frozen-lockfile`, `pnpm --filter @wasmchart/canvas build`, `pnpm exec playwright install chromium` (idempotent), `next build` with the explicit Turbopack flag of the pinned version (no dev mode), prototype rewrite (`rewrite.mjs`), `next start -p 3055`, the check (`check.mjs`), stop the server. If port 3055 is already in use at start, `run.sh` exits 1 up front naming the prerequisite; a `trap` kills `next start` on any exit, including interruption. (junior default, round 3) (junior default, round 2)
  - **Control flow:** missing prerequisites (no `packages/canvas/dist`, no wasm, Chromium not installable) are environment errors: exit 1 up front with a message. Otherwise every check prints `PASS`, `FAIL` or `SKIPPED (dependency failed)`; a failed step (e.g. `next build`, or the wasm not loading with the default loader) is a finding, later dependent checks print `SKIPPED`, and the script exits 0 once it reaches the end (C8). (junior default, round 2)
- `spikes/turbopack-trim/rewrite.mjs`: throwaway but readable; **moves** the wasm to a new name (copy with a custom section appended so the bytes and hash change, then delete the old file). New name = the old name with its hash segment replaced by the first 8 hex chars of the SHA-256 of the new bytes; if Turbopack's name has no separable hash segment, insert `-<8hex>` before `.wasm` and record that as a finding. It string-replaces the old file name in text files. (junior default, round 2) It finds the wasm by globbing `.next/**/*.wasm` (excluding `.next/cache/`) and expects exactly one; if there are several, that is a finding and only the `canvas*` one is rewritten. Text files are those with the extensions `.js .mjs .cjs .json .html .rsc .txt .map` (plus `.nft.json`), outside `.next/cache/`; any other file containing the old name is reported as a finding, not rewritten. It writes `{ "old": "<old name>", "new": "<new name>" }` to the git-ignored `spikes/turbopack-trim/rewrite-result.json`, which `run.sh` (for the "no file contains the old name" check, excluding the paths the report lists as excluded) and `check.mjs` read. (junior default, round 3)
- `spikes/turbopack-trim/check.mjs`: a plain Node script using `chromium` from `@playwright/test` (`chromium.launch()`, headless), **not** a spec and not matched by the root `testMatch`, with no Playwright config (T1's single root config is unaffected). It loads `http://localhost:3055/`, records requests with `page.on('request')`, and polls `getImageData` over the whole canvas (Canvas2D) every 100 ms for up to 10 s until any pixel differs from `#ffffff`; none → `FAIL`. (junior default, round 2) The canvas is selected as `#chart canvas`; no canvas after 10 s → `FAIL`. The old/new names come from `rewrite-result.json`. (junior default, round 3)
- `.gitignore` entries for `spikes/turbopack-trim/app/.next` and Playwright output.
- `.github/workflows/spike-turbopack-trim.yml` (`workflow_dispatch` only): builds the wasm and packages as WART-10's CI does, installs Playwright Chromium, runs `run.sh`.
- `docs/spikes/turbopack-trim.md` with the findings.

**Out of scope**
- The real `wasmchart trim` CLI (WART-47) and real Binaryen trimming.
- Next.js webpack builds (WART-45/WART-50); static export.
- CDN simulation (headers plus a written argument instead).

## Behaviour
The report must answer, with file paths and examples from the real build:
1. Where the wasm lands in `.next` and how its name/hash is formed.
2. Every file that references the wasm name: client chunks, server chunks, manifests, `.nft.json` traces, prerendered HTML/RSC payloads, `.next/cache`, and anything else. Found by grepping the bytes of every file under `.next` recursively (binary files and source maps included), each hit classified by file type.
3. Whether the server bundle includes or references the wasm (import must be server-safe, D10).
4. Whether a plain string replace is enough, or whether any file stores a length, SRI hash or other checksum (byte grep plus manifest inspection; `next start` is tested once, with `.next/cache` present).
5. Caching: `next start` response headers for the old and new URLs (`Cache-Control` on `/_next/static/**`; old URL 404, new 200), plus a written argument for CDN behaviour.
6. Whether the chart markers (`wasmchart:chart:<type>`, X4) survive in Turbopack's minified client chunks.
7. The Next.js version tested (latest release of the current major at least 7 days old, C4) and anything version-specific. Findings come from the local macOS run; the CI run is evidence that the script also completes on Linux. Server-import safety (question 3) is observed by the build and `next start` not crashing.
8. A recommendation for WART-47: globs to scan and rewrite, excluded paths, the rewrite algorithm, risks.

The Playwright check (Chromium, headless): the canvas has a non-background pixel (theme background `#ffffff`, P7) and `page.on('request')` saw the new wasm name.

## API
None (spike). `bash spikes/turbopack-trim/run.sh` exits 0 when it ran to completion.

## Acceptance criteria
- [ ] `docs/spikes/turbopack-trim.md` answers questions 1–8.
- [ ] `bash spikes/turbopack-trim/run.sh` on a clean checkout (after the WART-4 wasm build) runs to completion, exits 0, and prints for each check whether it passed: build, rewrite, chart draws, new name requested, no file under `.next` (outside the paths the report names as excluded) contains the old name, old URL 404 from `next start`.
- [ ] `spike-turbopack-trim.yml` is merged first, then run with `gh workflow run spike-turbopack-trim.yml`; the run link is added to the report in a follow-up PR (C10). A CI failure caused by the environment gets a workflow-fix PR (D12) and a rerun; a failure that is a finding goes in the report. The ticket is Done once the follow-up PR merges.

## Testing
The script is the test. No unit tests.

## Definition of done
- [ ] Report, script and workflow merged; run link added in the follow-up PR (C10)
- [ ] `docs/tickets/WART-47-*.md` *Notes* link the report (also when the finding is positive); if a finding affects WART-47 (or WART-43), a Linear comment on that ticket says it needs re-grooming, and only its *Notes* are edited (C8)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Server-side rendering of charts? → A: no; only a server-safe import (repo: docs/decisions.md D10)
- Q: General standalone trim command? → A: no (repo: docs/decisions.md D13)
- Q: Which Next.js version? → A: current major only, latest release pinned exactly, 7-day rule (repo: docs/decisions.md D21, C4)
- Q: Dependencies and what if unmerged? → A: WART-4, 5, 8, 28, 30; wait, no stubs (repo: docs/decisions.md T2, C9)
- Q: Loader and config? → A: default loader, at most `transpilePackages`, no library changes; record any failure (author)
- Q: Negative findings? → A: a documented negative finding is success; affected tickets get a Linear comment and a *Notes* edit (repo: docs/decisions.md C8)
- Q: Workflow for the CI run? → A: own `spike-turbopack-trim.yml`; merge, dispatch, link in a follow-up PR (repo: docs/decisions.md C10)
- Q: Workspace membership and pins? → A: `spikes/*` workspace member, exact pins (author)
- Q: CDN evidence? → A: `next start` headers plus a written argument (author)
- Q: Must the spike trim for real? → A: no; prove rename + rewrite (author)
- Q: Port, request check, script polish? → A: port 3055, `page.on('request')`, throwaway but readable (junior default)
- Q: How is the Playwright check run, given T1? → A: plain `check.mjs` using `chromium` from `@playwright/test`; no spec, no config (junior default, round 2)
- Q: App spec, size, pixel read and wait? → A: hard-coded 10-point line, 640×400, light theme; poll `getImageData` up to 10 s (junior default, round 2)
- Q: Does `rewrite.mjs` delete the old file; new name? → A: move it; hash segment replaced by 8 hex of SHA-256, or `-<8hex>` inserted if there is no segment (junior default, round 2)
- Q: `run.sh` on a failed step or missing prerequisite? → A: PASS/FAIL/SKIPPED, exit 0 at the end; missing prerequisites exit 1 up front (junior default, round 2)
- Q: What does `run.sh` install and build? → A: frozen install, canvas build, Chromium install; wasm assumed built (junior default, round 2)
- Q: Spike package name and root tooling? → A: private `@wasmchart-spikes/turbopack-trim`, no scripts; `tsconfig.json` committed; root lint/tsc skip `spikes/` (junior default, round 2)
- Q: How far does the old-name search go? → A: every file under `.next`, bytes, classified; one `next start` with cache present (junior default, round 2)
- Q: Build mode? → A: `next build` with Turbopack only; default static prerender (junior default, round 2)
- Q: Which run is authoritative? → A: local macOS for findings; CI as Linux evidence; environment failures fixed by PR (junior default, round 2)
- Q: How does `check.mjs` find the canvas? → A: `#chart canvas` (junior default, round 3)
- Q: How are old/new names shared; how is the wasm found? → A: glob `.next/**/*.wasm`, expect one; `rewrite-result.json` (junior default, round 3)
- Q: Which files are text? → A: WART-47's extension list, excluding `.next/cache`; other hits are findings (junior default, round 3)
- Q: Busy port or interruption? → A: exit 1 up front; `trap` kills the server (junior default, round 3)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Assumed: the spike's `@playwright/test` and `react` pins are its own exact pins (C4), even if they differ from the root's; server-import safety is judged by `next build`/`next start` not crashing; the exports used are WART-28/WART-30's `register`, `line`, `createChart`; WART-47's Notes link the report; the ticket is Done only after the follow-up PR with the CI run link merges.
- Known risk from `docs/mvp-breakdown.md`: Turbopack output layout (manifests, server vs client chunks, hashed references).

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: dependencies → author: WART-4, 5, 8, 28, 30 (T2); wait per C9
- B2: loader and config → author: default loader, at most `transpilePackages`, no library changes, record any failure
- B3: CI workflow → author: own `spike-turbopack-trim.yml` per C10
- B4: workspace membership and Playwright → author: `spikes/*` member with exact pins; rest junior default (X14)
- B5: CDN evidence → author: headers plus a written argument
- C1: Next.js pin and flags → D21, C4; junior default (X14)
- C2: script polish → junior default (X14)
- C3: negative findings → C8
- C4: edits outside the spike → author: WART-47 Notes plus a Linear comment (C8)

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: plain `check.mjs` via the Playwright API, outside T1's config → junior default
- B2: fixed spec, size, theme; `getImageData` polling for 10 s → junior default
- B3: rewrite moves the file; 8-hex SHA-256 name rule → junior default
- B4: PASS/FAIL/SKIPPED, exit 0 at end; prerequisites exit 1 → junior default
- C1: install/build steps in `run.sh` → junior default
- C2: private spike package, no scripts; tooling ignores `spikes/` → junior default
- C3: byte grep of all of `.next` → junior default
- C4: Turbopack `next build` only, static prerender → junior default
- C5: macOS findings authoritative; CI as evidence → junior default
- Assumptions made explicit: dependencies merged first; Next.js 7-day pin; server-import safety observed by build/start; Done after the follow-up PR; WART-47 Notes linked even when positive

### Round 3
Verdict: NOT READY (no blocking questions). Folded:
- C1: `#chart canvas` → junior default
- C2: glob for one wasm; `rewrite-result.json` shares names → junior default
- C3: WART-47's text extension list; other hits are findings → junior default
- C4: busy port → exit 1; `trap` cleanup → junior default
- Assumptions made explicit in Notes

### Round 4: READY
