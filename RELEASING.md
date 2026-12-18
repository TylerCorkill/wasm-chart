# Releasing

Real publishing is **held** (D18): this project has no `NPM_TOKEN`, publishes nothing to npm and creates no npm scope. The pipeline below runs everything up to the publish and stops at a dry run.

## The six packages

`@wasmchart/canvas`, `@wasmchart/gpu`, `@wasmchart/vite-plugin`, `@wasmchart/webpack-plugin`, `@wasmchart/esbuild-plugin` and `@wasmchart/cli` share one version (a `fixed` group in `.changeset/config.json`). Every other package in the repo is private.

## Adding a changeset

Every PR that changes a published package adds one changeset (X12), `minor` while the version is 0.x:

```sh
pnpm changeset
```

Pick the packages the PR touches (a change to `wasmchart-core`, `wasmchart-render` or `wasmchart-wasm` counts as touching the two packages that ship the wasm) and write one line for the changelog. `pnpm changeset status` shows what the pending changesets add up to. Versions in `package.json` are never edited by hand and never committed by a feature PR.

## What the pipeline does

`.github/workflows/release.yml` (not a required check):

- **On a PR** touching `packages/**`, `.changeset/**`, `scripts/release/**`, the workflow, the root `package.json` or `pnpm-lock.yaml`: builds, then runs `node scripts/release/dry-run.mjs`. That copies the checkout to a temporary directory, runs `pnpm changeset version` there, runs `pnpm -r publish --dry-run` for `packages/*`, and asserts that exactly the six packages would go out at `0.1.0` with no tags. A following `git diff --exit-code` step proves the working tree is untouched. It also runs `node scripts/release/check-names.mjs` (whether the six npm names are free; reports only, never fails) and the tests in `scripts/release/` (`workflows.test.mjs` forbids an npm token, `id-token` in `release.yml`, and any publish command without `--dry-run`; `tarballs.test.mjs` packs every package and checks the contents, licenses and entry points).
- **On a push to `main`**: builds, then `changesets/action` opens or updates the "Version Packages" pull request from the pending changesets. Its publish script is `node scripts/release/dry-run.mjs`, which only reports. No tags and no GitHub releases are created.

## The Version Packages pull request

Leave it open. Merging it is a release decision, and real publishing is held. If the repository setting "Allow GitHub Actions to create and approve pull requests" is off, the action cannot open it; that is recorded in the PR that introduced this pipeline, and the rest of the pipeline is unaffected.

## When publishing is decided

That is a separate piece of work: create the npm scope or org, decide the names if any is taken (the check-names table lists them), add credentials and provenance, replace the dry-run publish script, and run `docs/release-checklist.md` by hand first. None of that exists today.
