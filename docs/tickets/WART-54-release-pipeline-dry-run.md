---
id: WART-54
title: Set up the release pipeline with a dry-run publish
status: ready
groomed: 2026-12-11, 4 rounds
tracker: https://linear.app/theboiler/issue/WART-54
depends-on: [WART-2, WART-3, WART-4, WART-10, WART-42, WART-44, WART-45, WART-46, WART-47, WART-48, WART-49, WART-50, WART-51, WART-52, WART-53]
---

## Why
The six public packages must be releasable together under one version with correct licenses and contents, from a repeatable pipeline rather than a laptop. Publishing itself is held (D18). Done when the release pipeline runs a dry-run publish of all six packages green in CI at 0.1.0 and the npm name availability is checked and reported.

**Start condition** (round 3): every `depends-on` ticket is merged (so all six packages exist). If any isn't, leave this ticket blocked with a note and do not start.

**Versions** (author, round 3): all six packages must start at `0.0.0`, so the `minor` bump gives `0.1.0`. If any is at another version, this PR sets it to `0.0.0` and the PR says so.

**Missing `dist`** (junior default, round 3): `dry-run.mjs` fails closed (C7) with `run pnpm build first` when any package's `dist/` is missing; it never builds. `tarballs.test.mjs` runs `pnpm build` only if a `dist/` is missing.

## Scope
**In scope**
- `.changeset/config.json` (created by WART-3): ensure one `fixed` group `["@wasmchart/canvas", "@wasmchart/gpu", "@wasmchart/vite-plugin", "@wasmchart/webpack-plugin", "@wasmchart/esbuild-plugin", "@wasmchart/cli"]`; `access: "public"`, `baseBranch: "main"`, `commit: false`. Private packages are handled by WART-3's `privatePackages: { version: false, tag: false }`, which stays. `ignore` lists only private packages that no public package depends on (in any dependency field); if `pnpm changeset status` or `version` errors because of `ignore`, drop it to `[]`, rely on `privatePackages`, and note it in the PR. (junior default, round 2)
- **One `minor` changeset** in this PR naming all six packages (X12). Versions in `package.json` are **never committed** by this ticket.
- License files: each of the six packages has `LICENSE-MIT` and `LICENSE-APACHE` as real file copies of the root files (WART-2), byte-identical, used as-is (X12). No license text is edited, and no copyright holder is added. `"license": "MIT OR Apache-2.0"`.
- Package metadata in each of the six (junior default, round 2 for the exact values):
  - `repository`: `{ type: "git", url: "git+https://github.com/TylerCorkill/Wasm-chart.git", directory: "packages/<dir>" }` with `<dir>` = `canvas`, `gpu`, `vite-plugin`, `webpack-plugin`, `esbuild-plugin`, `cli`.
  - `homepage`: `https://tylercorkill.github.io/Wasm-chart/` (D19), set on any package where it is missing or different; left alone where it already equals that URL (WART-53 may have set it).
  - `keywords`: `chart`, `charts`, `wasm`, `webassembly`, `data-visualization`, plus canvas `canvas`; gpu `webgpu`, `webgl`; vite-plugin `vite`; webpack-plugin `webpack`; esbuild-plugin `esbuild`; cli `cli`, `turbopack`.
  - `engines.node: ">=24"` (WART-3's Node major) on the plugins and CLI only.
  - `publishConfig.access: "public"`.
  - Allowlist `files`: `dist`, `auto.js` (canvas/gpu only), `README.md`, `LICENSE-*`; the `.wasm` lives under `dist/`.
- `scripts/release/check-names.mjs`: `npm view <name> name` for each of the six names (30 s timeout each; `E404` → `available`, success → `taken`, anything else → `error` with the message), then a scope row `@wasmchart (scope)` reported as `available?` when every package name 404s (an unauthenticated check can't tell more; the limitation is printed below the table as: `Scope existence can't be checked without npm credentials; an unauthenticated check only shows that the package names are unclaimed.` Tests assert the scope row and its status, not this text; round 3). `E404` is detected by searching npm's stderr or JSON error output for the string `E404`. Markdown table `name | status | detail`, the six packages then the scope row. Exit 0 always (reports, does not gate).
- `scripts/release/dry-run.mjs`: in a throwaway copy of the checkout, runs `pnpm changeset version`, then `pnpm -r --filter "./packages/*" publish --dry-run --no-git-checks`; parses pnpm's dry-run lines of the form `+ <name>@<version>` (private packages are skipped by pnpm) and asserts exactly the six names at `0.1.0`; creates no tags and prints no `New tag:` lines; the throwaway copy is deleted in a `finally`. Nothing is committed.
  - **Throwaway copy** (shared with `tarballs.test.mjs`): `fs.cp(repoRoot, mkdtemp(os.tmpdir()), { recursive: true, verbatimSymlinks: true, filter: excludes .git })`, including `node_modules` and the built `dist/` (wasm included); no reinstall. If the copied pnpm symlinks don't resolve, fall back to `pnpm install --offline --frozen-lockfile` in the copy. Works without `git`. (junior default, round 2)
  - **No pending changesets** (e.g. on `main` after the Version Packages flow): print `no pending changesets, nothing to dry-run` and exit 0 without asserting. (junior default, round 2)
- `.github/workflows/release.yml`:
  - On PRs touching `packages/**`, `.changeset/**`, `scripts/release/**`, the workflow file, the root `package.json` or `pnpm-lock.yaml`: build (WART-10's build steps copied, same caching), run `dry-run.mjs`, `check-names.mjs` and the release Vitest tests; outputs to `$GITHUB_STEP_SUMMARY`.
  - On push to `main`: WART-10's build steps first (same as the PR job), then `changesets/action` with `version: pnpm changeset version` (the "Version Packages" PR flow, enabled; permissions `contents: write`, `pull-requests: write`) and `publish: node scripts/release/dry-run.mjs`. The Version Packages PR is left open: merging it is a release decision held by D18. If a repo setting blocks the action from opening PRs, leave it as is, note it in the PR and in Linear (C5).
  - Not added to the required checks.
- Tests (X12): `scripts/release/tarballs.test.mjs`, `check-names.test.mjs` (`npm view` stubbed for 404/200/error), `workflows.test.mjs`. `tarballs.test.mjs` is excluded from the root Vitest run (root config `exclude` entry, kept) and runs only in `release.yml` through a second config, `vitest.release.config.ts` at the root, whose `include` is only `scripts/release/tarballs.test.mjs` with `testTimeout: 300000`: `pnpm vitest run --config vitest.release.config.ts` (a CLI file filter cannot override `exclude`; author, round 3). The other two stay in the root run. The PR job's "release Vitest tests" step runs the root config's `pnpm vitest run scripts/release/check-names.test.mjs scripts/release/workflows.test.mjs`, then the release config. Build steps and cache keys copied verbatim from WART-10. (junior default, round 2)
- `RELEASING.md` at the root: adding a changeset, what the pipeline does, that real publishing is held (D18) and the Version Packages PR is not merged until then.

**Out of scope**
- Any real `npm publish`, an `NPM_TOKEN`, provenance/OIDC, creating the npm scope or org (D18).
- Renaming packages if names are taken (reported only; D3, D18).
- Docs site deploy (WART-53); wrappers (D14); Rust crates (D2).

## Behaviour
- `tarballs.test.mjs` builds, runs `changeset version` in a throwaway copy (as `dry-run.mjs`; the other tickets' changesets stay in place, this one only has to make every package `minor`), `pnpm pack --pack-destination <tmp>` for the six packages, and reads each tarball. Per tarball: (a) has `package.json`, `README.md`, `LICENSE-MIT`, `LICENSE-APACHE`, `dist/…`; canvas/gpu also `auto.js` and their `.wasm`; (b) no path outside the allowed set `package.json`, `README.md`, `LICENSE-MIT`, `LICENSE-APACHE`, `dist/**`, and root `auto.js` (canvas/gpu only); (c) every `main`/`module`/`types`/`exports`/`bin` target exists; (d) license files equal the root files byte for byte; (e) version is `0.1.0`.
- A missing package `README.md` is added as a short placeholder (the package name and "see the docs site" with the D19 URL) and noted in the PR (D12).
- `workflows.test.mjs`: no file in `.github/workflows/` contains `NPM_TOKEN`; **`release.yml` only** contains no `id-token` (WART-53's `docs.yml` legitimately needs `id-token: write` for `actions/deploy-pages`); every line containing `pnpm publish`, `npm publish` or `changeset publish` also contains `--dry-run`; the `changesets/action` `publish:` input is exactly `node scripts/release/dry-run.mjs`.
- Name-check results are copied by hand from the job summary into the PR description; `error` rows are acceptable. The scope row is `available?` when every package row is `available`, and `unknown` otherwise (any `taken` or `error`), with the same limitation text printed. (junior default, round 2)

## API
No library API change.

## Acceptance criteria
- [ ] `release.yml` on the PR: `dry-run.mjs` passes, listing exactly the six packages at `0.1.0`, and a following `git diff --exit-code` step proves the working tree has no version change afterwards.
- [ ] `check-names.mjs` runs in CI; its table is in this ticket's PR description.
- [ ] `tarballs.test.mjs`, `check-names.test.mjs` and `workflows.test.mjs` pass.
- [ ] `pnpm changeset status` shows all six packages in one fixed group with a `minor` bump (a local check, output pasted into the PR description; not a CI step, so WART-10's checkout steps stay verbatim).
- [ ] After merge, the push-to-`main` run of `changesets/action` succeeds (opens or updates the Version Packages PR, or the C5 note is recorded) and publishes nothing.

## Testing
Vitest via the root config (X12); the dry run in CI.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] `RELEASING.md` written
- [ ] Name check results in the PR description
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green; no waiting for owner review (D16)

## Decisions
- Q: Publish 0.1 to npm? → A: no; dry run only, no `NPM_TOKEN`, names checked and reported (repo: docs/decisions.md D18)
- Q: What if a name is taken? → A: report it; renames only when a real publish is decided (repo: docs/decisions.md D3, D18)
- Q: Rust crates public? → A: no (repo: docs/decisions.md D2)
- Q: License? → A: `MIT OR Apache-2.0`; root files copied verbatim; no copyright holder invented (repo: docs/decisions.md D4, X12; author)
- Q: Tooling and versioning? → A: pnpm + changesets, one fixed group (repo: docs/decisions.md D7)
- Q: Repository and homepage URLs? → A: `github.com/TylerCorkill/Wasm-chart`; docs at `https://tylercorkill.github.io/Wasm-chart/` (repo: docs/decisions.md D15, D19)
- Q: Framework wrappers? → A: no (repo: docs/decisions.md D14)
- Q: How does the dry run reach 0.1.0? → A: one `minor` changeset; CI runs `changeset version` in a throwaway checkout and never commits it (repo: docs/decisions.md X12; author)
- Q: Version PR flow? → A: enabled; the publish script is dry-run only; the Version Packages PR stays open (author; repo: docs/decisions.md D18)
- Q: Tarball rules, `files`, metadata values, name-check contract, grep rules, triggers, build steps, required check, missing READMEs? → A: as in Scope/Behaviour (junior default)
- Q: Dependencies? → A: complete list per T2 (repo: docs/decisions.md T2)
- Q: `id-token` ban vs WART-53's `docs.yml`? → A: the ban applies to `release.yml` only (author, round 2)
- Q: `ignore` vs `privatePackages`? → A: keep WART-3's `privatePackages`; `ignore` only for private packages nothing public depends on, else empty, noted (junior default, round 2)
- Q: How is the throwaway copy made? → A: `fs.cp` without `.git`, with `node_modules` and `dist`, `verbatimSymlinks`; offline reinstall fallback; deleted in `finally` (junior default, round 2)
- Q: `main` run with no pending changesets? → A: build first; `dry-run.mjs` prints "nothing to dry-run" and exits 0; no tag lines (junior default, round 2)
- Q: Where does `tarballs.test.mjs` run? → A: excluded from the root run; only in `release.yml`, 300 s timeout (junior default, round 2)
- Q: `repository.directory`, `homepage`, `engines`, keywords? → A: as listed in Scope (junior default, round 2)
- Q: Scope row when a name isn't available? → A: `unknown` (junior default, round 2)
- Q: Allowlist incl. `package.json`? → A: allowed set as in Behaviour (junior default, round 2)
- Q: CI steps? → A: WART-10's steps and cache keys verbatim; all three test files (junior default, round 2)
- Q: How does `tarballs.test.mjs` run despite `exclude`? → A: `vitest.release.config.ts` with `--config` (author, round 3)
- Q: "No version change" check? → A: `git diff --exit-code` step after the dry run (junior default, round 3)
- Q: `changeset status` check? → A: local, recorded in the PR (junior default, round 3)
- Q: Starting versions? → A: any non-`0.0.0` package is set to `0.0.0` (author, round 3)
- Q: Missing `dist` in `dry-run.mjs`? → A: fail closed; only the tarball test builds (junior default, round 3)
- Q: Unmerged dependency? → A: blocked with a note, not started (junior default, round 3)
- Q: Scope limitation text? → A: fixed text; tests don't match it (junior default, round 3)
- Q: How is the work merged? → A: PR from the Linear branch (`gitBranchName`), squash-merged once required checks are green; no PR waits for the owner (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on (docs/decisions.md D12).

## Notes
- Assumed: `changesets/action` pinned exactly (C4); default `GITHUB_TOKEN`; changesets' default Version Packages PR text and CHANGELOGs (CHANGELOG.md not in `files`); name-check results copied by hand after CI has run once.
- Plan M5 done-when mentions publishing; superseded by D18 for this project.

## Grooming log

### Round 1
Verdict: NOT READY. Questions and where each answer came from (folded into the ticket body and Decisions):
- B1: reaching 0.1.0 → author: one minor changeset; CI runs `changeset version` in a throwaway checkout, never committed
- B2: `changesets/action` setup → author: Version PR flow enabled, publish script dry-run only; the PR stays open (D18)
- B3: tarball test location and required check → junior default (X14); X12
- B4: tarball contents → junior default (X14)
- B5: missing READMEs → junior default (X14)
- C1: exactly six packages → junior default (X14)
- C2: name-check contract → junior default (X14)
- C3: PR description table → junior default (X14)
- C4: engines and keywords → junior default (X14)
- C5: metadata and license files → author: root license files copied as-is, no copyright holder invented (X12); rest junior default (X14)
- C6: publish grep rules → junior default (X14)
- C7: triggers and build steps → junior default (X14)
- C8: changeset config names → junior default (X14)
- C9: dependencies → T2

### Round 2
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: `id-token` ban applies to `release.yml` only → author override
- B2: keep `privatePackages`; minimal or empty `ignore` → junior default
- B3: throwaway copy via `fs.cp` with `node_modules` and `dist`, offline fallback → junior default
- B4: `main` job builds; no pending changesets → exit 0 with a message → junior default
- B5: `tarballs.test.mjs` only in `release.yml`, 300 s → junior default
- C1–C4: exact `directory`, `homepage`, `engines` (`>=24`) and keyword values → junior default
- C5: scope row `unknown` unless all available → junior default
- C6: allowed tarball paths → junior default
- C7: WART-10 steps verbatim; all three tests in the PR job → junior default
- Assumptions made explicit: all dependencies merged first (else D12 block); other changesets stay; `+ <name>@<version>` parsing; placeholder README text; default Version Packages PR text; PR title per C2

### Round 3
Verdict: NOT READY. All answers folded into the body and Decisions:
- B1: `vitest.release.config.ts` run with `--config` → author (guess)
- C1: `git diff --exit-code` after the dry run → junior default
- C2: `changeset status` local, in the PR → junior default
- C3: non-`0.0.0` packages set to `0.0.0` → author
- C4: `dry-run.mjs` fails closed on missing `dist` → junior default
- C5: start condition stated in the body → junior default
- C6: fixed limitation text, not asserted → junior default
- Assumptions made explicit in Notes

### Round 4: READY
