# @wasmchart/cli

`wasmchart trim` removes the charts an app does not use from `canvas.wasm` / `gpu.wasm` after a **Next.js Turbopack** build. Turbopack has no plugin hook for rewriting output files, so the trim runs after `next build`: it finds the wasm, trims it, gives it a new name and rewrites every reference, so no cache can serve a stale copy.

Supported Next.js: the current major only (16.x, tested with Turbopack, `next build --turbopack`). Linux and macOS; Windows is not supported. Node 24 or later.

## Setup

```sh
npm install --save-dev @wasmchart/cli
```

<!-- #region setup -->
```jsonc
// package.json of the Next.js app
{
  "scripts": {
    "build": "next build --turbopack",
    "postbuild": "wasmchart trim .next"
  }
}
```
<!-- #endregion setup -->

Run it after **every** `next build`, on a fresh build output. A rebuild over a rewritten `.next` brings the original names back, and the trim must not be skipped for one of two variants deployed under the same CDN prefix.

## Usage

```
wasmchart trim [dir] [--dry-run] [--verbose] [--strict]
```

`dir` defaults to `.next`.

| Flag | Effect |
|---|---|
| `--dry-run` | Runs the whole pipeline in memory and writes nothing. Prints `would …` lines. |
| `--verbose` | After each summary, one line per rewritten file and one line with the old and new wasm name and byte sizes. With `--dry-run`: `  would rewrite <path>` and `  would write <name> <bytes> B`. |
| `--strict` | Exit 1 for `no wasm found` and for any `trimming skipped`. `nothing to trim` still exits 0. |
| `--help` | Usage and one line per flag. |
| `--version` | The version of the package. |

An unknown flag, an unknown command or extra arguments print the usage on stderr and exit 1.

## What it does

1. Finds `canvas*.wasm` and `gpu*.wasm` anywhere under `dir` (Turbopack puts them in `static/media/`). Everything under `dir/cache/` is ignored; symlinks are not followed.
2. Finds the charts the app uses: the `wasmchart:chart:<type>` markers in the client JavaScript under `dir/static/`, union over all pages. The same set applies to every wasm file.
3. Removes the `<chart>_build` exports of every other chart, and the code only they reach (`@wasmchart/trim`).
4. Writes the result next to the old file under a new name: the hash segment of `canvas.<hash>.wasm` becomes the first 8 hex digits of the SHA-256 of the new bytes (a name without a hash segment becomes `canvas-<8hex>.wasm`), and deletes the old file.
5. Replaces the old file name with the new one in every text file under `dir` (`.js .mjs .cjs .json .html .rsc .txt .map`, `.nft.json` included).
6. Checks that no file under `dir` (text or not) still contains the old name.

It is one transaction: if anything fails in any step for any wasm file, every file touched so far is restored from an in-memory backup and nothing is changed.

## Messages and exit codes

Errors go to stderr, summaries and `--verbose` / `--help` / `--version` output to stdout. `<dir>` is printed as you typed it.

| Message | Exit |
|---|---|
| `wasmchart: trimmed canvas.<hash>.wasm 271 KB → 232 KB (gzip 122 KB → 108 KB), removed histogram_build; rewrote 2 files` (one per wasm file; KB = 1024 bytes) | 0 |
| `wasmchart: nothing to trim` (every chart in the wasm is used, or the wasm was trimmed already) | 0 |
| `wasmchart: nothing to trim (no charts detected, keeping all)` | 0 |
| `wasmchart: no wasm found in <dir>` | 0 (`--strict`: 1) |
| `wasmchart: trimming skipped: <reason>` (an unreadable or non-wasm file, a write failure, `old name still referenced in <file>`, …); nothing was changed | 0 (`--strict`: 1) |
| `wasmchart: <dir> not found` (missing, not a directory or unreadable) | 1 |
| `wasmchart: restore failed: <reason>` (the backup could not be put back; check the build output) | 1 |
| usage error | 1 |

A second run prints `nothing to trim` and changes no file. With several wasm files one line is printed per file, and all summaries only after the whole run succeeded.

## Development

`pnpm --filter @wasmchart/cli test` builds the CLI, builds the fixture `tests/fixtures/next-turbopack-line-only` with Turbopack in `tests/.tmp/` (git-ignored) with `tests/prepare-turbopack.mjs`, trims it and runs the Vitest suite. The Playwright spec `tests/turbopack.spec.ts` serves the trimmed build with `next start -p 3056`:

```sh
WASMCHART_TURBOPACK=1 pnpm exec playwright test --project=chromium-webgl2 packages/cli
```

The prepared build is not rebuilt when the CLI or the fixture changes: delete `packages/cli/tests/.tmp` to force it. `pnpm build` must have run first (the fixture imports `@wasmchart/canvas`).
