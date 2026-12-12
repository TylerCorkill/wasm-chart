---
id: WART-3
title: Create pnpm workspace for api, canvas, gpu and conformance packages
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-3
depends-on: [WART-2]
---

## Why
The SDK ships as two npm packages with one identical API (D2). The plan gets that by writing the API once in a private `packages/api` folder and compiling it into both published packages. This ticket creates the pnpm workspace, the four packages, the TypeScript config and one build command that produces publishable ESM + `.d.ts` output for `@wasmchart/canvas` and `@wasmchart/gpu`. Solved when `pnpm build` on a clean checkout emits both `dist/` folders with types, and those types do not leak the private `@wasmchart/api` name.

## Scope
**In scope**
- Root: `package.json` (private, `"type": "module"`, `packageManager: "pnpm@<exact latest stable>"`, `engines.node: ">=24"`), `pnpm-workspace.yaml` (`packages: ["packages/*", "examples/*"]`), `.npmrc` (only if needed), `.nvmrc` (`24`), `tsconfig.base.json`, `vitest.config.ts`. The `.gitignore` from WART-2 already has the C3 entries; append any new ones (e.g. `*.tgz`) to it. Start only after WART-2 has merged.
- `packages/api` — `package.json`: `{ "name": "@wasmchart/api", "version": "0.0.0", "private": true, "type": "module", "exports": { ".": "./src/index.ts" }, "types": "./src/index.ts", "scripts": { "typecheck": "tsc --noEmit" } }`; `src/index.ts`; `tsconfig.json`. Not built on its own; canvas and gpu bundle it from source.
- `packages/canvas` — name `@wasmchart/canvas`, version `0.0.0`.
- `packages/gpu` — name `@wasmchart/gpu`, version `0.0.0`.
- `packages/conformance` — name `@wasmchart/conformance`, `"private": true`, a `package.json` and `README.md` stating it is filled by WART-27; no build, no `tsconfig.json`, no `typecheck` script.
- Bundler: **tsup** (author's choice; esbuild-based, emits ESM and bundled `.d.ts`). A shared `tsup.config.base.ts` at the root exports `makeConfig(pkg: 'canvas' | 'gpu')` returning the options below with `entry: { index: 'src/index.ts', element: 'src/element.ts', auto: 'src/auto.ts' }`; each package's `tsup.config.ts` is `export default makeConfig('<pkg>')`. Stay on tsup (no switch to another bundler in this ticket).
- `scripts/check-dist.mjs` (see Acceptance criteria).
- Tool devDependencies live in the **root** `package.json` only, pinned exactly (C4): `typescript`, `tsup`, `vitest`. `workspace:*` references between workspace packages are exempt from exact pinning.
- pnpm settings needed for installs to work (e.g. `onlyBuiltDependencies: [esbuild]` in `pnpm-workspace.yaml` when pnpm blocks build scripts) are allowed; list them in the PR.

**Out of scope**
- Any real API code: loader (WART-5), `createChart` (WART-8), element (WART-42), auto entry (WART-42).
- `.wasm` files in `dist/` (WART-4 adds them to the build).
- The release pipeline and publish workflow (WART-54). Copying `LICENSE-MIT`/`LICENSE-APACHE` into packages (X12; WART-54 adds them to `files`). README content (WART-53).
- ESLint/Prettier: not set up in M0; TS checking is `tsc --noEmit`.
- Making `https://cdn.jsdelivr.net/npm/@wasmchart/canvas/auto.js` resolve (CDN serves by file path, not `exports`): WART-42/WART-48.

**Changesets and test paths (X12, D7)**
- Create `.changeset/` with `@changesets/cli` (root devDependency, exact) via `pnpm changeset init`, then set `.changeset/config.json`: `"baseBranch": "main"`, `"fixed": [["@wasmchart/canvas", "@wasmchart/gpu"]]` (the plugins and CLI join the group when their packages exist; changesets rejects names of packages that don't exist yet), `"privatePackages": { "version": false, "tag": false }`, `"access": "public"`.
- This PR adds the first changeset (`minor`) naming `@wasmchart/canvas` and `@wasmchart/gpu`.
- Unit tests live in `packages/*/tests/**/*.test.ts` and `scripts/**/*.test.mjs` (root Vitest include). Browser specs follow T1 (WART-10).

**Round 2 details (X14)**
- `packages/conformance/package.json`: `{ "name": "@wasmchart/conformance", "version": "0.0.0", "private": true, "type": "module", "license": "MIT OR Apache-2.0" }`, no scripts.
- Root `package.json`: `"name": "wasm-chart"`, `"private": true`, `"type": "module"`, no `version`; only the scripts listed in this ticket (no `changeset` script; run `pnpm changeset` through the bin).
- First changeset: the generated random filename, frontmatter `'@wasmchart/canvas': minor` and `'@wasmchart/gpu': minor`, summary "Initial package scaffolding: ESM build with types for canvas and gpu." Keep the `.changeset/README.md` that `changeset init` generates.
- `scripts/check-dist.mjs` resolves paths from its own location (works from any cwd). Fail-closed (C7) is shown by manual negative runs recorded in the PR description (delete a dist file; inject `@wasmchart/api`); no test file.
- If the latest TypeScript breaks tsup's `.d.ts` build: first pin the newest TypeScript that works (C4, explained in the PR); use the alias + `rollup-plugin-dts` fallback only if no TypeScript version works.

## Behaviour
**tsconfig.base.json**: `strict: true`, `target: "ES2022"`, `module: "ESNext"`, `moduleResolution: "Bundler"`, `lib: ["ES2022", "DOM", "DOM.Iterable"]`, `isolatedModules: true`, `skipLibCheck: true`, `declaration: true`. `api`, `canvas` and `gpu` each have a `tsconfig.json` extending it with `"include": ["src"]` and a `typecheck` script (`tsc --noEmit`); `conformance` has neither. Root config files (`tsup.config.base.ts`, `vitest.config.ts`) are not typechecked.

**Entry points** (both canvas and gpu, identical shape):
| file | purpose now | becomes |
|---|---|---|
| `src/index.ts` | `export * from '@wasmchart/api'` | main API (WART-5, WART-8) |
| `src/element.ts` | `export {}` with a comment | registers `<wasm-chart>` (WART-42) |
| `src/auto.ts` | `export {}` with a comment | registers all charts + element (WART-42) |

`packages/api/src/index.ts` exports `export const VERSION = '0.0.0';` so the build has content.

**package.json of canvas** (gpu identical with `gpu` in place of `canvas`):
```json
{
  "name": "@wasmchart/canvas",
  "version": "0.0.0",
  "type": "module",
  "license": "MIT OR Apache-2.0",
  "files": ["dist"],
  "sideEffects": ["./dist/element.js", "./dist/auto.js"],
  "exports": {
    ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" },
    "./element": { "types": "./dist/element.d.ts", "import": "./dist/element.js" },
    "./auto": { "types": "./dist/auto.d.ts", "import": "./dist/auto.js" },
    "./canvas.wasm": "./dist/canvas.wasm",
    "./package.json": "./package.json"
  },
  "scripts": { "build": "tsup", "typecheck": "tsc --noEmit" },
  "devDependencies": { "@wasmchart/api": "workspace:*" }
}
```
`@wasmchart/api` is a **devDependency** and must be bundled (tsup `noExternal: ['@wasmchart/api']`, `dts: { resolve: ['@wasmchart/api'] }`), because it is never published. Shared chunks between the three entries are allowed (`splitting: true`); `format: ['esm']`, `target: 'es2022'`, `platform: 'neutral'`, `clean: true`, `sourcemap: true`, no minification (consumers' bundlers minify).

**Root scripts**: `build` = `pnpm --filter "./packages/*" -r build`; `typecheck` = `pnpm -r typecheck`; `test` = `vitest run` (root `vitest.config.ts`, `include: ['packages/*/tests/**/*.test.ts', 'scripts/**/*.test.mjs']`; no tests yet, so pass `--passWithNoTests`); `check:dist` = `node scripts/check-dist.mjs`.

**scripts/check-dist.mjs** for each of canvas and gpu: asserts `dist/index.js`, `dist/index.d.ts`, `dist/element.js`, `dist/element.d.ts`, `dist/auto.js`, `dist/auto.d.ts` exist; asserts zero occurrences of the string `@wasmchart/api` in `dist/**/*.d.ts` and `dist/**/*.js` (`.map` files are not scanned); fails closed (C7); exits non-zero with a message listing failures.

Output is **ESM only**; no CommonJS build.

## API
Package names `@wasmchart/canvas`, `@wasmchart/gpu` (D3, placeholders). Public subpaths: `.`, `./element`, `./auto`, `./<pkg>.wasm`, `./package.json`. Not breaking (nothing exists yet).

## Acceptance criteria
- [ ] On a clean clone, `pnpm install --frozen-lockfile && pnpm build` succeeds and creates `packages/canvas/dist/` and `packages/gpu/dist/` with the six files listed above each.
- [ ] `pnpm check:dist` exits 0.
- [ ] `pnpm typecheck` exits 0.
- [ ] `pnpm test` exits 0.
- [ ] `pnpm --filter @wasmchart/canvas pack --pack-destination <temp dir>` produces a tarball whose file list (`tar tzf`) contains only `package/package.json` and `package/dist/**`; same for gpu.
- [ ] `packages/api/package.json` and `packages/conformance/package.json` have `"private": true`; canvas and gpu do not.
- [ ] Root `package.json` has `packageManager` set to an exact pnpm version, and all devDependencies across the workspace use exact versions.

## Testing
No unit tests yet (the vitest harness is set up for WART-5). Verification is the commands above.

## Definition of done
- [ ] Acceptance criteria pass locally (CI arrives in WART-10).
- [ ] `pnpm-lock.yaml` committed.
- [ ] PR opened from the branch Linear names for this issue (`gitBranchName`) and squash-merged once all required checks are green; no PR waits for the owner (D16).

## Decisions
- Q: Package names and tag? → A: Placeholders `@wasmchart/canvas`, `@wasmchart/gpu`; rename (if any) happens in WART-54. (repo: docs/decisions.md D3)
- Q: Package manager? → A: pnpm workspaces pinned via `packageManager`, plus changesets with a fixed group. (repo: docs/decisions.md D7)
- Q: Who creates `.changeset/` and where do unit tests live? → A: This ticket; unit tests in `packages/*/tests/**/*.test.ts` and `scripts/**/*.test.mjs`; each PR touching a published package adds a `minor` changeset. (repo: docs/decisions.md X12)
- Q: Two packages, one API? → A: Yes; shared TS source in private `packages/api`. (repo: docs/decisions.md D2)
- Q: License field? → A: `MIT OR Apache-2.0`. (repo: docs/decisions.md D4)
- Q: What is `packages/api/package.json`? → A: private, `type: module`, `exports` `.` → `./src/index.ts`, `typecheck` script. (author)
- Q: Which packages get a tsconfig and typecheck script? → A: api, canvas, gpu; not conformance. (author)
- Q: Where do tool devDependencies live, and is `workspace:*` pinned? → A: Root only, exact versions; `workspace:*` exempt. (author; repo: docs/decisions.md C4)
- Q: Entry and shared config layout? → A: `makeConfig(pkg)` in `tsup.config.base.ts` with entries `{ index, element, auto }` from `src/`; each package's `tsup.config.ts` re-exports it in one line. (junior default)
- Q: May pnpm settings like `onlyBuiltDependencies` be added? → A: Yes, noted in the PR. (author)
- Q: Scan `.map` files in check-dist? → A: No. (author)
- Q: How many `@wasmchart/api` occurrences are allowed in dist? → A: Zero. (author)
- Q: Where is the vitest config, and are root config files typechecked? → A: Root `vitest.config.ts`; root configs are not typechecked. (author)
- Q: Switch from tsup to another bundler? → A: No, stay on tsup. (author)
- Q: tsconfig include? → A: `["src"]`. (author)
- Q: `.gitignore` handling and start time? → A: Append to the WART-2 `.gitignore`; start after WART-2 merges. (author; repo: docs/decisions.md C3)
- Q: Is the `./<pkg>.wasm` export pointing at a file that only exists after WART-4 intended, and does `pnpm pack` pass without it? → A: Yes; no check validates export targets, and pack passes because `files` is `["dist"]`. (junior default)
- Q: CommonJS output? → A: No, ESM only. (author)
- Q: Where does `pnpm pack` write? → A: `--pack-destination` to a temp dir. (author)
- Q: Lockfile, branch, commit format, versions? → A: `pnpm-lock.yaml` committed (C3); branch/status C1; PR title C2; versions C4. (repo: docs/decisions.md C1–C4)
- Q: Round 1 assumptions? → A: Correct as stated. (author)
- Q: Contents of conformance and root `package.json`? → A: As in Scope "Round 2 details". (junior default)
- Q: First changeset contents? → A: Random filename, both packages `minor`, summary "Initial package scaffolding: ESM build with types for canvas and gpu."; keep the generated README. (junior default)
- Q: How is check-dist's fail-closed behaviour shown? → A: Manual negative runs in the PR; no test; paths from the script's location. (junior default)
- Q: TypeScript vs tsup incompatibility order? → A: Pin an older TypeScript first; `rollup-plugin-dts` fallback only if none works. (junior default)
- Q: Round 2 assumptions (WART-2 merged else blocked; lockfile regenerated; bins from root; no `files` for api/conformance; `*.tgz` ignored; Node 24; versions in PR)? → A: Correct. (author)
- Q: Who merges, and how? → A: The implementer opens a PR from the Linear branch and squash-merges it on green; the owner may review after merge. (repo: docs/decisions.md D16)
- Q: What if CI (WART-10) has not merged yet? → A: Then there are no required checks; squash-merge once the acceptance criteria pass locally and say so in the PR. (author)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (repo: docs/decisions.md D12)

## Notes
- Plan: "Two SDKs → What keeps the two identical" and "Workspace" sections.
- If tsup cannot inline the private package's types with `dts.resolve`, an acceptable alternative is a TS path alias plus `rollup-plugin-dts`; the requirement is the `check:dist` result.

## Grooming log

### Round 1
- B1 api package.json → junior's guess: private, `type: module`, `exports`/`types` → `./src/index.ts`, typecheck script. (junior default)
- B2 tsconfig/typecheck per package → api, canvas, gpu yes; conformance no. (author)
- B3 devDependency location and pinning → root, exact; `workspace:*` exempt. (author)
- B4 entries and base config → shared base with entries index/element/auto; one-line per-package config. (junior default)
- B5 pnpm build-script settings → allowed, noted in PR. (author)
- C1 scan .map files → no. (author)
- C2 allowed `@wasmchart/api` occurrences → zero. (author)
- C3 vitest config location → root `vitest.config.ts`; root configs not typechecked. (author)
- C4 bundler choice → stay on tsup. (author)
- C5 tsconfig include → yes, `["src"]`. (author)
- C6 .gitignore/start order → append; after WART-2 merges. (author)
- C7 dangling `./<pkg>.wasm` export → intended; pack passes. (junior default)
- C8 module formats → ESM only. (author)
- C9 pack destination → temp dir via `--pack-destination`. (author)
- Assumptions → confirmed. (author)

- Post-round: X12 applied (`.changeset/` with fixed group, first changeset, `tests/` paths). (repo)

### Round 2
- C1 conformance/root package.json → junior's guess. (junior default)
- C2 first changeset → junior's guess. (junior default)
- C3 fail-closed evidence → manual PR runs; paths from script location. (junior default)
- C4 TS/tsup conflict → older TS first, then rollup-plugin-dts. (junior default)
- Assumptions → confirmed. (author)

### Round 3

READY. No questions; assumptions consistent with the ticket.
