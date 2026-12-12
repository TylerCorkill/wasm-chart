---
id: WART-57
title: Make the "setData while lost" loss spec runnable on WebGL2
status: ready
groomed: 2026-12-12, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-57
depends-on: [WART-40]
---

## Why
WART-40 (GPU device and context loss) tests `setData` called while the GPU is lost only in `chromium-webgpu`, where the test holds the loss by stubbing `navigator.gpu.requestAdapter`. In `chromium-webgl2` that spec is `test.skip`ped: the gpu package's `loseDevice()` test hook calls `WEBGL_lose_context.loseContext()` and then `restoreContext()` one task later (`setTimeout(…, 0)`), so the loss ends before the test can call `setData` and look at the lost state. WebGL2 therefore has no coverage of "update while lost, new data drawn after recovery". Done when that spec runs and passes in `chromium-webgl2` and the skip is gone.

## Scope
**In scope**
- `packages/gpu/src/recovery.ts`: extend the test hook so a WebGL2 loss can be held and then ended by the test (see API).
- `packages/gpu` test-hook wiring (wherever the `Symbol.for('wasmchart.test')` hook object gets `loseDevice`; follow the existing WART-40 wiring).
- `packages/conformance/tests/gpu-loss.spec.ts`: the test "setData while the loss is held shows the new data after recovery" runs in both projects. Remove the `test.skip(testInfo.project.name !== 'chromium-webgpu', …)` line and its comment. In `chromium-webgl2` it holds the loss with the new hook option instead of the `requestAdapter` stub.
- `packages/conformance/README.md`: the line WART-40 added about `loseDevice()` also documents the new option and `restoreDevice()`.

**Out of scope**
- Any change to production behaviour: recovery logic, retry counts, W050, chart state machine, Rust code. Only the test hook changes.
- The WebGPU variant of the test (keeps stubbing `requestAdapter`; unchanged).
- A WebGL2 give-up / failed-rebuild fault-injection test (WART-40 decided it is implemented but untested).
- The canvas package's test hook (it does not get `loseDevice`).
- Firefox/WebKit (WART-51).

## Behaviour
- Default `loseDevice()` behaviour is unchanged for both backends (WebGL2: `loseContext()`, then `restoreContext()` after one task), so every existing WART-40 test keeps its meaning.
- New, WebGL2 only: `loseDevice({ hold: true })` calls `loseContext()` and does **not** schedule `restoreContext()`. The page is in state `lost` (like the default path, set synchronously) until the test calls `restoreDevice()`.
- `restoreDevice()` calls `restoreContext()` on the same shared context's `WEBGL_lose_context` extension. The browser then fires `webglcontextrestored` and the existing recovery path runs unchanged (one attempt, rebuild, redraw every live chart). It is a no-op (no throw, no log) if no held loss is pending.
- On WebGPU, `loseDevice({ hold: true })` is not supported: it logs `console.error('wasmchart: loseDevice({ hold }) is WebGL2 only')` and does nothing; `restoreDevice()` is a no-op. (The WebGPU spec keeps its stub.)
- If `WEBGL_lose_context` is absent: same `console.error` as today, nothing else happens.
- While held: `setData` / `update` never throw, their stages run (counter `ingest` +1), nothing renders (`render` unchanged), `whenRendered()` stays pending. After `restoreDevice()`: `whenRendered()` resolves, `render` rises by 1 per live chart, and the redrawn pixels and `svg()` show the new data.
- Only `hold: true` sets a "held" flag. `restoreDevice()` does nothing unless that flag is set, and clears it. Any `loseDevice(...)` call (held or default) while a hold is pending does nothing (no second `loseContext()`, no scheduled restore), so a hold only ends through `restoreDevice()`. `loseDevice({ hold: false })` and `loseDevice({})` behave exactly like `loseDevice()`. `restoreDevice()` never touches the restore scheduled by a default `loseDevice()`. The hook does not guard against `restoreDevice()` being called before `webglcontextlost` was dispatched; the spec waits five rAFs first. The WebGPU `console.error` is a misuse guard only; no spec calls it.
- Hold must survive more than one animation frame; the spec waits five rAFs while lost, as the WebGPU variant does.

## API
Test-hook only (`Symbol.for('wasmchart.test')` on the gpu package's chart object), not public API, not in the release bundle's types or size budget:
```ts
interface Hook {
  loseDevice(options?: { hold?: boolean }): void; // hold: WebGL2 only
  restoreDevice(): void;                           // ends a held WebGL2 loss; no-op otherwise
}
```
Exported from `recovery.ts` as `loseDevice(options?)` and `restoreDevice()`; the hook object wiring added by WART-40 is extended with `restoreDevice`. No breaking change, no wasm change.

## Acceptance criteria
- [ ] `chromium-webgl2`: the spec "setData while the loss is held shows the new data after recovery" runs (not skipped) and passes: after `loseDevice({ hold: true })`, `setData('a', columns(7))` on chart 0, five rAFs: `render` unchanged, `ingest` +1, `whenRendered()` still pending 50 ms later; after `restoreDevice()` and `await whenRendered()`: `render` +2 (both charts on the page redraw, as in the WebGPU variant), chart 0's `svg()` equals the control chart's, and canvas pixels match the control chart within WART-27's pixelmatch rule (threshold 0.1, `includeAA: false`, ≤0.5% differing; the existing `expectSamePixels`).
- [ ] `chromium-webgpu`: the same spec still passes unchanged in behaviour (it still uses the `requestAdapter` stub).
- [ ] `gpu-loss.spec.ts` contains no `test.skip` that mentions WebGL2 holding a loss, and no reference to a skipped "setData while lost" case remains.
- [ ] Every other `gpu-loss.spec.ts` test passes unchanged in both projects (default `loseDevice()` behaviour untouched).
- [ ] No "too many active WebGL contexts" console message during the new test.
- [ ] `packages/conformance/README.md` documents `loseDevice({ hold })` and `restoreDevice()`.
- [ ] `pnpm lint` and type-check pass. A changeset (X12) names `@wasmchart/gpu`, `minor`, with a one-line summary ("test hook: hold and restore a WebGL2 loss"), because `recovery.ts` is production source.
- [ ] Size: the hook is defined in every build (X7, WART-36), so the release bundle may grow by the few lines added. Keep the added code minimal; any existing size budget in CI must still pass (none is configured today); state the measured change, if any, in the PR description.

## Testing
Playwright, `packages/conformance/tests/gpu-loss.spec.ts`, via the root config, projects `chromium-webgl2` and `chromium-webgpu` (the latter non-gating while CI has no WebGPU adapter, T1). Run `pnpm build:wasm:test` first. Run the new test 20 times in `chromium-webgl2` (`--repeat-each=20`) and require 0 failures before merging, to show the held loss is not flaky.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Repeat-20 run recorded in the PR description
- [ ] README line updated

## Decisions
- Q: Hold mechanism? → A: a `hold` option on the existing `loseDevice()` hook plus a separate `restoreDevice()`, rather than a separate `loseContext` hook or stubbing the extension; this reuses the shared-context lookup already in `recovery.ts` (author)
- Q: Is the new hook public API? → A: no; test-hook only, like `loseDevice` (author)
- Q: Should WebGPU also support hold? → A: no; the stub already works there (author)
- Q: Expected `render` delta after recovery? → A: +2, because both charts on the page redraw, identical to the WebGPU variant (repo: existing spec)
- Q: Changeset? → A: yes, `@wasmchart/gpu` minor; `recovery.ts` is production source so the X12 test exemption does not apply (repo: X12)
- Q: Size limit? → A: no numeric limit exists; the hook ships in every build (X7); keep added code minimal, report any measured change in the PR (repo: X7, WART-36)
- Q: Start before WART-40 merges? → A: no; `depends-on: [WART-40]`, wait for PR #62 to merge (C9). If merged code differs from this ticket's names or wording, follow the merged code and note the difference in the PR (author)
- Q: Hold edge cases, premature restore, WebGPU hold misuse, README wording? → A: as written in Behaviour; README gets one short line naming `hold`, `restoreDevice()` (always pair them) and WebGL2-only (author)
- Q: Repeat-20 evidence and PR title? → A: paste the Playwright summary line in the PR; title `test(gpu): hold a WebGL2 loss in the setData-while-lost spec (WART-57)` (author, repo: C2)
- Q: Default `loseDevice()` while a hold is pending? → A: no-op, same as a second hold (author, round 2)
- Q: Assumptions (hold/`{}` equal default; reuse existing helpers; no recovery timeout fires during the hold; PR evidence and title) → A: all correct; if a timeout does fire, the unforeseen clause applies (author)
- Q: Merge flow? → A: PR from the Linear branch, squash-merged on green CI (repo: D16, C1, C2)

## If something unforeseen comes up
Pick the simplest option that meets the acceptance criteria and explain it in the PR description. If the held WebGL2 loss cannot be made reliable in Chromium (repeat-20 shows flakes that cannot be removed without production changes), stop, leave the skip in place with its WART-57 link, mark this issue blocked in Linear with a comment saying what failed, and do not change production code.

## Notes
- Origin: WART-40 (PR #62), `docs/tickets/WART-40-gpu-device-and-context-loss.md`, decision "setData during a held loss in WebGL2".
- Hook code: `packages/gpu/src/recovery.ts` `loseDevice()`.
- `WEBGL_lose_context`: `loseContext()` fires `webglcontextlost`; the context is only restored by `restoreContext()` (recovery's handler calls `preventDefault()` on lost so restore is allowed).

## Grooming log

### Round 1: NOT READY
- B1 changeset → added, minor for @wasmchart/gpu (repo)
- B2 size criterion contradictory → rewritten, no numeric budget exists (repo)
- B3 WART-40 unmerged → wait, follow merged code on differences (author)
- C1 hold/restore edge cases → specified in Behaviour (author)
- C2 premature restore → no guard, spec waits rAFs (author)
- C3 WebGPU hold error → misuse guard only (author)
- C4 README wording → one short line (author)

### Round 2: NOT READY
- C1 default loseDevice while held → no-op (author)
- Assumptions reviewed, all correct (author)

### Round 3: READY
