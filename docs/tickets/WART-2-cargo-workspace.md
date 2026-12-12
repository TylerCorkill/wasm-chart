---
id: WART-2
title: Create Cargo workspace with core, render and wasm crates
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-2
depends-on: []
---

## Why
Every later ticket adds Rust code to one of three crates, and the plan's main structural promise is that the engine (`wasmchart-core`) never depends on browser crates, so it builds and tests natively with plain `cargo test`. This ticket creates the empty workspace, the feature layout that lets one boundary crate be built twice (Canvas2D and GPU), formatting and lint settings, and a check that fails if `wasmchart-core` ever gains a web dependency. Solved when the commands below pass on a clean checkout.

## Scope
**In scope**
- Git bootstrap (D15). The working folder is not a git repository yet and the GitHub repo `git@github.com:TylerCorkill/Wasm-chart.git` (private) is empty. Steps: `git init -b main`; `git remote add origin git@github.com:TylerCorkill/Wasm-chart.git`; write the root `.gitignore` (C3 list: `/target`, `node_modules/`, `dist/`, `.DS_Store`, `.claude/settings.local.json`, `.env*`) and commit it together with everything already in the folder (`CLAUDE.md`, `.claude/` except `settings.local.json`, `docs/`) as the first commit `chore: import planning docs`, then `git push -u origin main`. If the push or any GitHub step fails, follow C5 (never force-push or change the remote; leave the ticket blocked in Linear with a comment). Then create the Linear branch for this ticket and make the workspace changes there, delivered as a PR (D16). Because no CI exists until WART-10, "all required checks green" means there are none; squash-merge once the acceptance-criteria commands pass locally.
- Repo root licence files (D4, X12): `LICENSE-APACHE` = the unmodified Apache License 2.0 text from https://www.apache.org/licenses/LICENSE-2.0.txt; `LICENSE-MIT` = the standard MIT text with the line `Copyright (c) 2026 Tyler Corkill`.
- Repo root: `Cargo.toml` (workspace), `Cargo.lock` (committed, C3), `rust-toolchain.toml`, `rustfmt.toml`. The `.gitignore` from the first commit already covers `/target`.
- `crates/wasmchart-core/` (lib), `crates/wasmchart-render/` (lib), `crates/wasmchart-wasm/` (`crate-type = ["cdylib", "rlib"]`).
- Feature declarations (empty for now, filled by later tickets):
  - `wasmchart-render`: `canvas = []`, `wgpu = []`, `svg = []`, `default = []`.
  - `wasmchart-wasm`: `canvas = ["wasmchart-render/canvas", "wasmchart-render/svg"]`, `gpu = ["wasmchart-render/wgpu", "wasmchart-render/svg"]`, `default = []`.
- `scripts/check-core-deps.sh`: fails if `wasmchart-core` depends (directly or transitively, any target, any features) on `web-sys`, `js-sys` or `wasm-bindgen`.
- The empty module folders from the plan in `wasmchart-core/src/` (`spec`, `data`, `transform`, `scale`, `layout`, `guide`, `scene`, `theme`, `charts`), each a `mod.rs` containing only a one-line `//!` doc comment, all nine declared `pub mod <name>;` in `lib.rs`. `charts/` holds only `mod.rs` (no `line.rs`/`histogram.rs` yet; WART-30/WART-34 add them).

**Out of scope**
- Any engine code (DataSet WART-11, scales WART-13, scene WART-16, etc.).
- Building `.wasm` files, wasm-bindgen CLI, wasm-opt (WART-4).
- The npm workspace (WART-3) and CI (WART-10).
- Adding `web-sys` to render's `canvas` feature (WART-8) or `wgpu` to its `wgpu` feature (WART-7).
- Copying the licence files into npm packages (X12; WART-54).

## Behaviour
Workspace settings (author's engineering choices):
- `[workspace] resolver = "3"`, `members = ["crates/*"]`.
- `[workspace.package]`: `edition = "2024"`, `license = "MIT OR Apache-2.0"`, `publish = false`, `version = "0.0.0"`. Each crate inherits these (`edition.workspace = true`, etc.).
- `[workspace.lints.clippy] all = { level = "warn", priority = -1 }`; each crate has `[lints] workspace = true`. Warnings are made fatal on the command line (`-D warnings`), not in the manifest.
- `[profile.release]`: `lto = "fat"`, `codegen-units = 1`, `opt-level = "s"` (wasm size matters; WART-4 builds with this profile).
- `rust-toolchain.toml`: `channel` = the latest stable Rust version on the day of implementation, as an exact number (e.g. `"1.92.0"`, not `"stable"`); `components = ["rustfmt", "clippy"]`; `targets = ["wasm32-unknown-unknown"]`.
- `rustfmt.toml`: `edition = "2024"` only; otherwise defaults.
- `wasmchart-wasm`: depends on `wasmchart-core`, `wasmchart-render` and `wasm-bindgen` pinned exactly (`wasm-bindgen = "=0.2.N"`, latest at implementation). Its `src/lib.rs` contains only a crate `//!` doc comment and the guard below (no exports; WART-4 adds the first). Enabling both `canvas` and `gpu` is a mistake: `src/lib.rs` contains `#[cfg(all(feature = "canvas", feature = "gpu"))] compile_error!("enable exactly one of the features `canvas` or `gpu`");`. With neither feature it compiles (so `cargo test --workspace` works).
- `wasmchart-core`: `pub const VERSION: &str = env!("CARGO_PKG_VERSION");` plus one unit test asserting it is non-empty, so `cargo test` runs at least one test.
- `wasmchart-render`: an empty (std) lib depending on `wasmchart-core`, with a crate doc comment naming the three features.

`scripts/check-core-deps.sh` (bash, `set -euo pipefail`) fails closed (C7): if `cargo tree` itself fails, the script exits non-zero. It checks normal and build dependencies only (`-e normal,build`); dev-dependencies are deliberately not checked, so a test-only helper may use web crates.
```
out="$(cargo tree -p wasmchart-core --all-features --target all -e normal,build --prefix none --format '{p}')"
if grep -Eq '^(web-sys|js-sys|wasm-bindgen) ' <<<"$out"; then
  echo "wasmchart-core must not depend on web-sys, js-sys or wasm-bindgen:"; grep -E '^(web-sys|js-sys|wasm-bindgen) ' <<<"$out"; exit 1
fi
echo "ok: wasmchart-core has no web dependencies"
```

## API
No public API. Crates are private (D2). The feature names `canvas` / `gpu` on `wasmchart-wasm` and `canvas` / `wgpu` / `svg` on `wasmchart-render` are used by WART-4, WART-7 and WART-8.

## Acceptance criteria
- [ ] `cargo test --workspace` passes and runs ≥1 test.
- [ ] `cargo fmt --all -- --check` passes.
- [ ] `cargo clippy --workspace --all-targets -- -D warnings` passes.
- [ ] `cargo clippy -p wasmchart-wasm --target wasm32-unknown-unknown --features canvas -- -D warnings` and the same with `--features gpu` pass.
- [ ] `cargo build -p wasmchart-wasm --features canvas,gpu` fails with the `compile_error!` message.
- [ ] `scripts/check-core-deps.sh` exits 0 on the workspace as delivered.
- [ ] Temporarily adding `wasm-bindgen` to `wasmchart-core`'s `[dependencies]` makes `scripts/check-core-deps.sh` exit non-zero (shown in the PR description; the change is not committed).
- [ ] `cargo build -p wasmchart-core --target <host triple>` succeeds (C6), i.e. core is native-buildable.
- [ ] Running `scripts/check-core-deps.sh` with a broken `Cargo.toml` (e.g. a typo, not committed) exits non-zero (fail-closed, C7; shown in the PR description).
- [ ] `Cargo.lock` is committed; `git status` after a build shows no untracked `target/`.
- [ ] `LICENSE-MIT` and `LICENSE-APACHE` exist at the repo root; `LICENSE-APACHE` matches the official text byte-for-byte apart from line endings; `LICENSE-MIT` contains the line `Copyright (c) 2026 Tyler Corkill`.

## Testing
Native `cargo test` only. The negative check for the deps script is done by hand once and recorded in the PR description.

## Definition of done
- [ ] All acceptance-criteria commands pass locally (CI arrives in WART-10, which runs them).
- [ ] PR title and body follow C2 (e.g. `build(workspace): create Cargo workspace with core, render and wasm crates (WART-2)`); body lists the pinned Rust and wasm-bindgen versions (C4).
- [ ] Linear status moved per C1 (In Progress → In Review → Done; remote branch deleted after merge).
- [ ] Repository bootstrapped (D15): the existing docs, `CLAUDE.md`, `.claude/` and the files from this ticket are pushed to `main` of `git@github.com:TylerCorkill/Wasm-chart.git` as described under Scope.
- [ ] PR opened from the branch Linear names for this issue (`gitBranchName`) and squash-merged once all required checks are green; no PR waits for the owner (D16).

## Decisions
- Q: Engine language? → A: Rust compiled to wasm. (repo: docs/decisions.md D1)
- Q: Public Rust API? → A: No; crates stay private (`publish = false`). (repo: docs/decisions.md D2)
- Q: License field? → A: `MIT OR Apache-2.0`. (repo: docs/decisions.md D4)
- Q: Is there a git repo / GitHub remote, and who creates the first commit? → A: `git@github.com:TylerCorkill/Wasm-chart.git`, private and empty; WART-2 runs `git init`, makes the first commit on `main` and pushes it. (repo: docs/decisions.md D15)
- Q: With no CI yet, what does "green" mean for this PR? → A: No required checks exist until WART-10; merge once the acceptance-criteria commands pass locally, and say so in the PR. (author)
- Q: Must the deps check fail if `cargo tree` errors, and are dev-dependencies checked? → A: Fails closed; only normal and build deps are checked (`-e normal,build`). (repo: docs/decisions.md C7; author)
- Q: What goes in the first commit, and what is ignored? → A: `.gitignore` with the C3 list, `CLAUDE.md`, `docs/`, and `.claude/` except `settings.local.json`. (repo: docs/decisions.md C3; author)
- Q: Commit `Cargo.lock`? → A: Yes. (repo: docs/decisions.md C3)
- Q: Which branch, Linear statuses, and what if push/GitHub access fails? → A: Linear `gitBranchName`, statuses per C1; on access failure never force-push or change the remote, block the ticket with a comment. (repo: docs/decisions.md C1, C5)
- Q: How are the core module folders declared? → A: All nine `pub mod` in `lib.rs`, each `mod.rs` with one `//!` line; `charts/` has only `mod.rs`. (author)
- Q: Commit and PR title format? → A: Conventional Commits, `<type>(<scope>): <summary> (WART-n)`. (repo: docs/decisions.md C2)
- Q: What goes in `wasmchart-wasm/src/lib.rs` now? → A: A `//!` doc comment and the `compile_error!` guard only. (author)
- Q: Which versions are "latest"? → A: Latest stable on the day work starts, pinned exactly, ≥7 days old, recorded in the PR. (repo: docs/decisions.md C4)
- Q: Which target triple for the native build? → A: The host triple. (repo: docs/decisions.md C6)
- Q: Assumptions from round 1 (Rust/wasm, private crates, empty features filled by later tickets, `cargo test --workspace` builds the wasm crate natively with no features)? → A: Correct as stated. (author)
- Q: Which ticket creates the root licence files? → A: This one; packages copy them verbatim later. (repo: docs/decisions.md D4, X12)
- Q: Who is the MIT copyright holder? → A: Tyler Corkill: `Copyright (c) 2026 Tyler Corkill`. (user, 2026-12-11)
- Q: Who merges, and how? → A: The implementer opens a PR from the Linear branch and squash-merges it on green; the owner may review after merge. (repo: docs/decisions.md D16)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (repo: docs/decisions.md D12)

## Notes
- Plan: `docs/architecture-plan.html`, section "Workspace" (folder tree, core has no web-sys/wasm-bindgen).

## Grooming log

### Round 1
- B1 deps check could pass when `cargo tree` fails → script rewritten fail-closed; normal+build deps only. (author, C7)
- B2 first-commit contents and ignore list → C3 ignore list; `.claude/` minus `settings.local.json`; `.gitignore` in first commit. (repo C3, author)
- B3 commit `Cargo.lock`? → yes. (repo C3)
- B4 branch, Linear status, push failures → C1/C5. (repo)
- C1 module declarations → `pub mod` all nine, `//!` line each, `charts/` only `mod.rs`. (author)
- C2 commit/PR format → C2. (repo)
- C3 Linear statuses → C1. (repo)
- C4 contents of wasm crate `lib.rs` → doc comment + `compile_error!` only. (author)
- C5 "latest" versions → C4. (repo)
- C6 target triple → host triple, C6. (repo)
- Assumptions → confirmed, recorded in Decisions. (author)

- Post-round: X12 moved `LICENSE-MIT`/`LICENSE-APACHE` creation here; MIT copyright holder left as an owner question. (repo)

### Round 2
- MIT copyright holder → still open with the owner; left TBD, nothing else changed. (user, pending)
- MIT copyright holder → Tyler Corkill. (user, 2026-12-11)

### Round 3: READY
