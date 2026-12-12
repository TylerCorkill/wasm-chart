---
id: WART-10
title: Set up CI
status: ready
groomed: 2026-12-11, 5 rounds
tracker: https://linear.app/theboiler/issue/WART-10
depends-on: [WART-2, WART-3, WART-4, WART-5]
---

## Why
Every later ticket's "done" means "passes in CI" (and PRs squash-merge on green, D16), and the plan's quality budgets, conformance suite and smoke apps all run there. This ticket creates the GitHub Actions workflow that builds and tests the Rust and TypeScript sides, builds both wasm files, publishes a size report, and creates the project's single Playwright setup (T1) with a smoke check in four browser lanes. Solved when a PR shows all gating jobs green with the size report attached, and `main` requires them.

## Scope
**In scope**
- GitHub Actions in `git@github.com:TylerCorkill/Wasm-chart.git` (D15). `.github/workflows/ci.yml`, triggered on `pull_request` and on `push` to `main`. Top-level `permissions: { contents: read }`; every job has `timeout-minutes: 30`; `concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: ${{ github.event_name == 'pull_request' }} }` (pushes to `main` are never cancelled).
- **The single root `playwright.config.ts` (T1).** No other ticket creates a Playwright config or adds projects; later tickets only add specs and `webServer` entries. Contents:
  - `testMatch`: `tests/browser/**/*.spec.ts`, `packages/*/tests/**/*.spec.ts`, `examples/**/tests/**/*.spec.ts` (`testDir: '.'`, `testIgnore: ['**/node_modules/**']`).
  - Exactly four projects, below.
  - `webServer`: an array; this ticket adds one entry, the smoke page (`command: 'pnpm smoke:serve'`, `url: 'http://localhost:4173'`, `reuseExistingServer: !process.env.CI`). WART-8 adds the playground entry.
  - `retries: process.env.CI ? 1 : 0`; `reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list'`; `use: { trace: 'retain-on-failure' }`.
  - `@playwright/test` in root devDependencies, latest stable pinned exactly (C4).
  - Root script `test:browser` = `playwright test`; it assumes `pnpm build` has already run (documented in the README).
- Smoke page `tests/smoke-ci/index.html` + `main.ts` + `vite.config.ts` (`preview.port: 4173`, `strictPort: true`), built and served by root script `smoke:serve` = `vite build tests/smoke-ci && vite preview tests/smoke-ci`. The root `package.json` gains devDependencies `@wasmchart/canvas` and `@wasmchart/gpu` (`workspace:*`) and `vite` (exact) so the page resolves them. The page has `<link rel="icon" href="data:,">` so there is no favicon 404.
- Spec `tests/browser/smoke.spec.ts`.
- `scripts/size-report.mjs`: turns `reports/wasm-sizes.json` (WART-4) into `reports/size-report.md`; exits non-zero if the input is missing (C7). No unit test file; the `build` job running it is the check.
- Tool caching: `Swatinem/rust-cache`, `actions/setup-node` with pnpm cache, Playwright browser cache.
- Branch protection on `main`, set with `gh api` (see Behaviour), with the exact commands committed as `scripts/protect-main.sh` so it can be re-run when job names change.

**Out of scope**
- Failing on size budgets, and the speed regression guard (2× the committed CI baseline, D17): WART-52. No speed checks exist in M0, so this ticket adds none; it reports sizes only. No test asserts wall-clock time (X5).
- Making `firefox` and `webkit` gating, Firefox/WebKit-specific fixes, per-project tolerance multipliers, the wasm-bindgen-test job and `docs/release-checklist.md`: WART-51 (T1, X13). Conformance specs: WART-27. Smoke apps: WART-48–50.
- Adding any Playwright project other than the four below (T1).
- Release/publish workflow (WART-54). PR comments from the bot (artifact + job summary only). Linear status changes from CI.

## Behaviour
Runner: `ubuntu-24.04`. Workflow-level `env: { TZ: UTC }`. Toolchain from `rust-toolchain.toml` (including the `wasm32-unknown-unknown` target); Node from `.nvmrc`; pnpm via `corepack enable` (uses `packageManager`). Third-party actions pinned to the full commit SHA of their latest release, with a version comment.

Jobs (the `name:` of each job is what GitHub registers as the status check):
1. **`rust`**: `cargo fmt --all -- --check`; `cargo clippy --workspace --all-targets -- -D warnings`; `cargo clippy -p wasmchart-wasm --target wasm32-unknown-unknown --features canvas -- -D warnings` and with `--features gpu`; `cargo test --workspace`; `scripts/check-core-deps.sh`. No `wasm-bindgen-cli` needed.
2. **`build`** (wasm + TS): a step reads the wasm-bindgen version from `Cargo.lock` (`grep -A1 'name = "wasm-bindgen"' Cargo.lock`) into a step output and installs `wasm-bindgen-cli` at that version (`taiki-e/install-action` with `wasm-bindgen@<ver>`); only this job installs it. Then `pnpm install --frozen-lockfile`; `pnpm build` (runs `build:wasm` then the TS build); `pnpm check:dist`; `pnpm typecheck`; `pnpm test`; `pnpm check:ssr` (it rebuilds and packs; the duplicate build is accepted); `node scripts/size-report.mjs`; append `reports/size-report.md` to `$GITHUB_STEP_SUMMARY`; upload artifact `size-report` (`reports/wasm-sizes.json`, `reports/size-report.md`); after `check:ssr`, upload artifact `packages-dist` with two `path:` lines, `packages/canvas/dist` and `packages/gpu/dist`. If `spikes/trim/run.mjs` exists, also run `pnpm exec playwright install --with-deps chromium` and then `pnpm spike:trim` (WART-6; its browser check uses headless Chromium).
3. **`browser (<project>)`**: a matrix over the four projects, `needs: build`, named `browser (${{ matrix.project }})`. Each downloads `packages-dist` (to `path: packages`, since upload-artifact strips the common `packages/` prefix), then a step checks the layout (`test -f packages/canvas/dist/canvas.wasm && test -f packages/gpu/dist/gpu.wasm`, failing otherwise), runs `pnpm exec playwright install --with-deps <engine>`, then `pnpm test:browser --project=<project>`, and uploads `playwright-report/` and `test-results/` as artifact `playwright-<project>` on failure. Matrix entries carry a `gating` flag, and the job sets `continue-on-error: ${{ !matrix.gating }}`:
   - `chromium-webgl2`: gating.
   - `chromium-webgpu`: gating if the runner gets a WebGPU adapter; otherwise non-gating (T1), see below.
   - `firefox`, `webkit`: non-gating until WART-51 merges (X13).
   Each matrix entry also has an `engine` field for `playwright install`: `chromium-webgpu` and `chromium-webgl2` → `chromium`, `firefox` → `firefox`, `webkit` → `webkit`. `channel: 'chromium'` needs no extra install. Browser jobs run `pnpm install --frozen-lockfile` themselves and need no Rust toolchain.
   `chromium-webgpu` counts as gating only if the adapter is found in 3 consecutive runs on this PR, where a Playwright retry pass does not count as a success. If so: commit the matrix change to `gating: true`, then run `scripts/protect-main.sh` once (so it includes `browser (chromium-webgpu)`). A later flake after protection is set is out of scope here.

**Size report** (`reports/size-report.md`): a Markdown table `| package | raw bytes | gzip bytes |` for canvas and gpu, plus rustc and wasm-bindgen versions. No comparison with `main` yet.

**Playwright projects (exactly these four, T1):**
- `chromium-webgpu`: Playwright Chromium with `channel: 'chromium'` (new headless, not the headless shell) and launch args for a software WebGPU adapter. Start from `--enable-unsafe-webgpu`, `--enable-features=Vulkan`, `--use-angle=swiftshader`, `--use-webgpu-adapter=swiftshader`; adjust until `navigator.gpu.requestAdapter()` returns non-null on the CI runner, and keep the final flags in `playwright.config.ts` with a comment. If no flag combination yields an adapter on GitHub-hosted runners, the project stays in the config, its matrix entry is `gating: false`, it is left out of the required checks, and the PR says so (T1: non-gating while the runner has no WebGPU adapter). That is the expected T1 state, not a blocked ticket.
- `chromium-webgl2`: Playwright Chromium, `channel: 'chromium'`, with `--disable-features=WebGPU` and `--use-angle=swiftshader`. WebGPU is really unavailable; no init-script deletes (T1).
- `firefox`, `webkit`: Playwright defaults, bundled versions (D20).

Specs parametrise over the **package** (`canvas`, `gpu`) inside each project (T1). The gpu package uses `backend: 'auto'`, so its backend follows the project; a spec that draws reads the internal `data-wasmchart-backend` attribute (until WART-39 adds `chart.backend`) and records it as a Playwright annotation. A spec skipped in a project uses `test.skip` with a comment linking the WART Linear issue that will un-skip it.

**Smoke page** (`tests/smoke-ci/`): imports `init` from `@wasmchart/canvas` and from `@wasmchart/gpu` (built `dist/`), calls both, then probes capabilities. Writes JSON to `<pre id="result">`: `{ "canvasInit": true|false, "gpuInit": true|false, "webgpuAdapter": true|false, "webgl2": true|false, "errors": [..] }`. `webgl2` = `document.createElement('canvas').getContext('webgl2') !== null`; `webgpuAdapter` = `!!navigator.gpu && (await navigator.gpu.requestAdapter()) !== null`; `errors` holds `String(e)` for every caught failure. No chart is created. `#result` stays empty until every probe has settled, then is written once, even when something failed.

**smoke.spec.ts**, per project and per package where it applies. It waits with an auto-waiting `expect(page.locator('#result')).not.toBeEmpty()`, then `JSON.parse`s the text. In `chromium-webgpu` without an adapter the `webgpuAdapter === true` assertion simply fails (no `test.skip`); `continue-on-error` keeps the workflow green while the lane is non-gating.
- all four projects: `canvasInit === true`, `gpuInit === true`, `errors` empty, and no `console` message of type `error` and no `pageerror` event.
- `chromium-webgpu`, `chromium-webgl2`: `webgl2 === true`.
- `firefox`, `webkit`: `webgl2` is recorded as an annotation; asserted `true` unless the engine on the Linux runner has no WebGL2, in which case that assertion is skipped for the project with a comment linking WART-51.
- `chromium-webgpu`: `webgpuAdapter === true`.
- `chromium-webgl2`: `webgpuAdapter === false`.

**Branch protection (`scripts/protect-main.sh`)**: order of work: (1) open the PR, (2) let the workflow run so the check names exist, (3) run `scripts/protect-main.sh`, (4) show a throwaway PR with a failing required check, (5) squash-merge this PR on green. The script runs `gh api -X PUT repos/TylerCorkill/Wasm-chart/branches/main/protection` with: required status checks `rust`, `build`, `browser (chromium-webgl2)`, plus `browser (chromium-webgpu)` only if that lane is gating (strict: branch must be up to date); `enforce_admins: false`; `required_pull_request_reviews: null` (no review required, D16); `restrictions: null`; `allow_force_pushes: false`; `allow_deletions: false`. It also sets `allow_squash_merge=true` (`gh api -X PATCH repos/TylerCorkill/Wasm-chart -f allow_squash_merge=true`). The implementer runs it with their own `gh` login, which has admin rights on the repo. If GitHub refuses branch protection for this private repo (HTTP 403 "Upgrade to GitHub Pro"), try a repository ruleset (`gh api repos/TylerCorkill/Wasm-chart/rulesets`) with the same required checks. If that is refused too, keep `scripts/protect-main.sh` committed, record the error in the PR, merge the PR anyway, and leave the ticket blocked in Linear with a comment saying what failed (C5). "Blocked" means the Linear issue stays out of Done, with that comment.

## API
None.

## Acceptance criteria
- [ ] A PR to `main` runs `rust`, `build` and the four `browser (<project>)` jobs; all gating jobs are green.
- [ ] The `build` job's run page has a `size-report` artifact containing `wasm-sizes.json` and `size-report.md`, and the job summary shows the size table.
- [ ] `smoke.spec.ts` passes in `browser (chromium-webgl2)`. It runs in all four jobs; for the non-gating jobs, a short per-project pass/fail summary taken from each job's `playwright test` step log is pasted into the PR description. If `chromium-webgpu` is gating, its log shows an adapter was found.
- [ ] `gh api repos/TylerCorkill/Wasm-chart/branches/main/protection` (or the ruleset) lists exactly the gating checks named above as required. On a throwaway PR with a failing required check, the PR checks list shows that check as "Required" and failing (the admin bypass is not tested).
- [ ] Deliberate failures each turn the run red (separate throwaway branches/PRs, closed unmerged and deleted afterwards; run links pasted into the PR description): a rustfmt violation, a clippy warning, a failing `cargo test`, a failing vitest test, a TS type error.
- [ ] Re-running CI on an unchanged commit uses caches (rust-cache "cache hit" in logs).
- [ ] The total workflow time on a warm cache (a re-run on the same commit) is recorded in the PR description (no limit is enforced, X5).

## Testing
The workflow is the test; verified on a real PR. Locally: `pnpm build && pnpm test:browser` runs all four projects (the WebGPU project may need a GPU or the same flags locally; note the results).

## Definition of done
- [ ] Acceptance criteria met on a PR.
- [ ] `main` protected as above (via `scripts/protect-main.sh`).
- [ ] Root README "Building" section (from WART-4) gains: `pnpm build` before `pnpm test:browser`, and that CI runs the four Playwright projects, with which are gating.
- [ ] PR opened from the branch Linear names for this issue (`gitBranchName`) and squash-merged once all required checks are green; no PR waits for the owner (D16).

## Decisions
- Q: Is WebGPU required in any lane? → A: No; the WebGL2 lane must pass. (repo: docs/decisions.md D5)
- Q: Package manager in CI? → A: pnpm via `packageManager`. (repo: docs/decisions.md D7)
- Q: GPU size budget to enforce? → A: None yet; report only. (repo: docs/decisions.md D11)
- Q: Server-import safety checked? → A: Yes, `pnpm check:ssr`. (repo: docs/decisions.md D10)
- Q: Tests' time zone? → A: `TZ=UTC` for all jobs. (repo: docs/decisions.md D6)
- Q: Which repository and CI system? → A: GitHub Actions in `git@github.com:TylerCorkill/Wasm-chart.git` (private). (repo: docs/decisions.md D15)
- Q: Playwright layout, projects and jobs? → A: One root config created here; exactly `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit`; specs parametrise over package; a matrix job `browser (<project>)`; `chromium-webgpu` non-gating while there is no adapter. (repo: docs/decisions.md T1)
- Q: Are Firefox and WebKit gating? → A: Not until WART-51 merges. (repo: docs/decisions.md X13)
- Q: How is WebGL2-only forced? → A: `--disable-features=WebGPU`, no init-script deletes. (repo: docs/decisions.md T1)
- Q: Is `main` protected, and by whom? → A: This ticket protects it via `gh api`, with the gating jobs as required checks and no required review. (repo: docs/decisions.md D15, D16; author)
- Q: Speed checks in CI? → A: None in M0; the 2× regression guard is WART-52; no wall-clock asserts. (repo: docs/decisions.md D17, X5)
- Q: Which browsers in CI? → A: Playwright Chromium, Firefox and WebKit (bundled versions) on every PR; real Safari/iOS and previous versions are a manual checklist (WART-51). (repo: docs/decisions.md D20)
- Q: How is the smoke page served? → A: `vite build` + `vite preview` on 4173 via `pnpm smoke:serve`; `webServer` array; `test:browser` assumes `pnpm build`. (author)
- Q: What if the WebGPU lane can't get an adapter? → A: It stays in the config as a non-gating job, left out of the required checks, and the PR says so. (repo: docs/decisions.md T1)
- Q: What if branch protection is refused? → A: Try a ruleset; if refused too, commit the script, record the error, merge anyway, and leave the ticket blocked with a comment. (author; repo: docs/decisions.md C5)
- Q: Order of steps and the meaning of "merge blocked"? → A: PR → first run → protect → throwaway failing PR → merge. "Blocked" = the failing check is shown as Required and failing; the admin bypass is not tested. (junior default)
- Q: Playwright version? → A: Latest on the day, pinned (C4). (repo: docs/decisions.md C4)
- Q: Which Chromium mode? → A: `channel: 'chromium'` (new headless) for both Chromium projects. (junior default)
- Q: What counts as an error in the smoke spec? → A: `errors` holds `String(e)` of caught failures; the spec fails on `console` errors and `pageerror`; the page has a data-URL favicon. (junior default)
- Q: Reporter, retries, artifacts? → A: `retries: 1` in CI, `github` + `html` reporters, report and traces uploaded on failure. (junior default)
- Q: Permissions, timeouts, concurrency? → A: `contents: read`; `timeout-minutes: 30`; cancel in progress only for `pull_request`. (junior default)
- Q: Who runs `protect-main.sh`? → A: The implementer, with their own admin `gh` login. (junior default)
- Q: Interaction with WART-6 and WART-8? → A: Proceed independently; WART-8 now depends on this ticket and adds its playground `webServer` entry here. Run `spike:trim` only if it exists. (author; repo: docs/decisions.md T1)
- Q: Duplicate build in `check:ssr`? → A: Accepted; upload `dist/` after `check:ssr`. (junior default)
- Q: Where is `wasm-bindgen-cli` installed? → A: Only in `build`, version read from `Cargo.lock` by `grep`. (junior default)
- Q: Round 1 assumptions (job names, wasm-opt from npm, `.nvmrc` 24, size-report input schema, no chart on the smoke page, README already exists, no bot comments or Linear changes from CI)? → A: Correct, except that browser jobs are now named `browser (<project>)` (T1). (author)
- Q: How does the smoke spec know the page is done? → A: `#result` is written once after everything settles; the spec auto-waits for it to be non-empty. (junior default)
- Q: Where do non-gating results come from? → A: Each job's `playwright test` step log; a per-project summary goes in the PR. (junior default)
- Q: When is the WebGPU lane gating? → A: After 3 consecutive runs with an adapter on the PR; later flakes are out of scope. (junior default)
- Q: Throwaway branches? → A: Separate branches, closed unmerged and deleted; run links in the PR. (junior default)
- Q: Project → install engine? → A: Chromium projects → `chromium`; `firefox`; `webkit`. (junior default)
- Q: Round 2 assumptions (init exported by both packages; browser jobs install deps but no Rust; branch from Linear; failing webgpu assertion with continue-on-error, no skip; no changeset; warm-cache re-run; plain size table)? → A: Correct. (author)
- Q: When does the WebGPU lane become gating, exactly? → A: 3 consecutive adapter runs (a retry pass doesn't count), then a `gating: true` commit, then `protect-main.sh` run once. (junior default)
- Q: How is `packages-dist` uploaded and restored? → A: Two `path:` lines; after download, verify the layout. (junior default)
- Q: Test file for the new scripts? → A: None. (junior default)
- Q: Who merges, and how? → A: The implementer opens a PR from the Linear branch and squash-merges it on green; the owner may review after merge. (repo: docs/decisions.md D16)
- Q: What counts as one of the 3 consecutive runs for gating `chromium-webgpu`? → A: Any workflow run on this PR, including a re-run of the same commit, counts. All 3 must use the final launch flags; changing the flags resets the count. Each must find the adapter on the first attempt (a Playwright retry pass doesn't count). (junior default)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (repo: docs/decisions.md D12)

## Notes
- Plan: "Testing layers" (headless Chrome with software GPU adapters; WebGPU switched off to force WebGL2).
- Known risk: headless WebGPU on software adapters can be flaky; T1 keeps that lane non-gating while there is no adapter.

## Grooming log

### Round 1
- B1 smoke page serving → vite build + preview on 4173; `webServer` array; build first. (author)
- B2 WebGPU lane without adapter → non-gating; later aligned with T1 (non-gating job, not a blocked ticket). (author, repo T1)
- B3 ordering / "blocked" / protection refused → junior's ordering and definition; merge anyway, ticket blocked (C5). (junior default, repo C5)
- B4 Playwright version → latest pinned (C4). (repo C4)
- C1 Chromium mode → `channel: 'chromium'`. (junior default)
- C2 smoke errors → `String(e)`, fail on console errors and `pageerror`, data-URL favicon. (junior default)
- C3 reporter/retries/artifacts → `retries: 1`, github + html, upload on failure. (junior default)
- C4 permissions/timeouts/concurrency → `contents: read`, 30 min, cancel only on PRs. (junior default)
- C5 who runs protection → implementer's admin `gh`. (junior default)
- C6 WART-6/8 interaction → proceed independently; WART-8 depends on WART-10 and adds its `webServer` entry (T1). (author, repo T1)
- C7 duplicate build → accepted; upload after `check:ssr`. (junior default)
- C8 wasm-bindgen-cli install → `build` only, `grep` from `Cargo.lock`. (junior default)
- Assumptions → confirmed; browser job names updated for T1. (author)
- Post-round: aligned with T1 (single config, four projects incl. `chromium-webgl2`, matrix jobs), X13 (firefox/webkit non-gating), X5 (no wall-clock asserts). (repo)

### Round 2
- C1 smoke completion → `#result` written once; auto-wait non-empty. (junior default)
- C2 non-gating results → step logs summarised in PR. (junior default)
- C3 WebGPU gating threshold → 3 consecutive runs. (junior default)
- C4 throwaway PRs → closed, deleted, links in PR. (junior default)
- C5 install engine mapping → as guessed. (junior default)
- Assumptions → confirmed. (author)

- WART-6 B1 (cross-ticket) → `build` job runs `pnpm exec playwright install --with-deps chromium` before `pnpm spike:trim`. (author)

### Round 3
- C1 WebGPU gating procedure → 3 consecutive adapter runs (retry passes don't count), `gating: true` commit, `protect-main.sh` once. (junior default)
- C2 artifact paths → two `path:` lines; layout verified after download. (junior default)
- C3 test file → none. (junior default)

### Round 4

NOT READY, one clarifying question (C1: what counts as a run toward the 3 consecutive `chromium-webgpu` runs). Answered with the junior's guess (X14) and recorded in Decisions.

### Round 5

READY. No questions. Assumptions noted: the 3-run check finishes before `protect-main.sh` runs once; a run without an adapter resets the count.
