---
id: WART-17
title: Add TextMeasure with browser and native implementations
status: ready
groomed: 2026-12-11, 9 rounds
tracker: https://linear.app/theboiler/issue/WART-17
depends-on: [WART-3, WART-4, WART-5, WART-10, WART-16, WART-56]
---

## Why
Layout (WART-18) needs the width of every tick label and title before anything is drawn. In the browser that must be the real width in the page's fonts; in native tests it must be deterministic so SVG snapshots never change between machines. Web fonts often load after the first layout, so charts need a way to re-lay out when fonts change. Solved when native widths are fixed numbers, browser widths are within 1px of a DOM span's width, and a late-loading font triggers a re-layout callback.

## Scope
**In scope**
- `crates/wasmchart-core/src/text/{mod.rs, fixed.rs}`: `TextMeasure` trait, `FixedMetrics`.
- `crates/wasmchart-wasm/src/text.rs`: `JsTextMeasure` (calls a JS import) with a width cache, export `text_measure_invalidate()`, and under the `fixtures` feature (WART-56) `fixture_text_width(family: &str, size: f32, weight: u16, italic: bool, text: &str) -> f32`, which measures through `JsTextMeasure` for the browser test.
- `crates/wasmchart-wasm/js/measure.js`: the JS measuring function, imported as a wasm-bindgen snippet with `#[wasm_bindgen(module = "/js/measure.js")]`, so it ships inside the glue and works with the raw test glue and the release glue alike.
- `packages/api/src/text/fonts.ts`: `fontsReady()`, `onFontsChanged(cb)` and the font-change registry (the only TS under `packages/api/src/text/`).
- If the packed glue is not bundled (so `snippets/` would be missing from `dist/`), this PR extends WART-4's build script to copy `snippets/` into each package's `dist/` and adds it to check-dist.
- `fonts.ts` gains an internal, non-exported `registerInvalidate(fn: () => void): void`; this PR edits WART-5's shared load path (`Loader.load()` in `createLoader`) to import `fonts.ts` and call it with the instance's `text_measure_invalidate` exactly once per instance, in the continuation that runs when the shared instantiation promise resolves, so a page that only calls `createChart` (through `loadWasm()`) also registers. WART-5's `Glue` type gains `text_measure_invalidate(): void`. Covered by a unit test. `fonts.ts` is not re-exported from the public entry.

**Out of scope**
- Layout itself (WART-18) and re-running layout for a real chart handle (handles arrive in WART-28/36; they subscribe to `onFontsChanged`).
- Text rendering (DOM label layer, WART-23).
- Line wrapping or multi-line text (all text is single-line in the MVP).

## Behaviour
```rust
// crates/wasmchart-core/src/text/mod.rs
pub trait TextMeasure { fn width(&self, text: &str, font: &Font) -> f32; } // CSS px; Font from WART-16
```
- Text height is not measured: layout treats every line as `font.size` tall (the em box), matching `VAlign` in WART-16.
- **`FixedMetrics`** (native, tests, snapshots): per-character advance widths for ASCII 32–126 from the Adobe Core 14 AFM metrics of Helvetica (weight < 600) and Helvetica-Bold (weight ≥ 600), in 1/1000 em; italic uses the upright table; any other char uses 556. `width = sum(advance) / 1000 × font.size`, ignoring `font.family`. No kerning.
- **Browser** (`js/measure.js`): `export function measureTextWidth(fontCss, text)` using a lazily created, cached `OffscreenCanvas(1, 1).getContext('2d')` (created on first call, never at import), `ctx.font = fontCss`, `ctx.measureText(text).width`. Font CSS string from Rust: `"{italic? 'italic ' : ''}{weight} {size}px {family}"`.
- **`JsTextMeasure`**: calls the JS function through a `#[wasm_bindgen]` import; caches widths in a `HashMap<(font css, text), f32>` capped at 10,000 entries (cleared when full). `text_measure_invalidate()` clears it.
- **Fonts** (`fonts.ts`):
  - `fontsReady(): Promise<void>` resolves immediately only when `document` or `document.fonts` is absent; otherwise it returns `document.fonts.ready`.
  - `onFontsChanged(cb: () => void): () => void` — one `loadingdone` listener is attached to `document.fonts` on the first `registerInvalidate` call or the first `onFontsChanged` subscription, whichever comes first; each event calls every registered `text_measure_invalidate()` once, then every subscriber. Returns an unsubscribe function. No-op on the server.
  - First layout of a chart awaits `fontsReady()` (wired by the chart lifecycle tickets; this ticket provides the function).
- Empty string → 0. Zero or negative font size → 0.
- Importing the module touches no `window`/`document` (D10).

**Implementation details (round 1)**
- **Instance registry**: `fonts.ts` keeps a module-level registry; each wasm instance registers its `text_measure_invalidate` once, from the shared load path when instantiation resolves (Round 6 details). A `loadingdone` event calls every registered function once, then the subscribers.
- **Raw export access in tests** (X15): `text.spec.ts` opens the X15 fixture page, imports `/packages/conformance/wasm/<pkg>.test.js`, calls its default init with the `.test.wasm` URL, then calls `fixture_text_width` (and `text_measure_invalidate`) on the module. The public `init({ wasm })` is not used for raw exports.
- **AFM tables**: two `const [u16; 95]` arrays (ASCII 32–126) hand-transcribed from the Adobe Core 14 `Helvetica.afm` and `Helvetica-Bold.afm` files, with a header comment citing the source and its licence terms. `FixedMetrics` iterates Unicode `char`s; weight ≥ 600 uses the bold table; control characters and every other non-table character use 556.
- **Width maths**: integer sum of advances, then `(sum as f32) / 1000.0 * size`; tests compare within 1e-4.
- **Fonts in CI**: the gating Chromium projects run on the Playwright Ubuntu image; keep the 1 px tolerance and the strings. A Firefox or WebKit failure stays as is (non-gating until WART-51, X13).
- **Test font**: a small OFL subset of Noto Sans (Latin + digits) committed under `packages/api/tests/fixtures/fonts/` with its `OFL.txt`, added with `document.fonts.add(face)` and then loaded with `face.load()`.
- **Cache**: a `thread_local!` cache in the wasm crate (so the free function `text_measure_invalidate` can clear it); key = (font CSS, text); size formatted with Rust `{}` (`12`), family passed through unescaped. Cleared before an insert when `len >= 10_000`, with a native unit test using a mock measurer.
- **Edge inputs**: non-finite or ≤ 0 size → 0; a non-finite JS result → 0. If `OffscreenCanvas` or its 2D context is unavailable, `measureTextWidth` throws a clear error (no fallback).
- **Listener lifecycle**: the listener is removed only when there are no subscribers **and** no registered instances; a later `registerInvalidate` or subscribe re-adds it. There is no unregister path for instances (by design), so once an instance is registered the listener stays for the page's life. Unit tests cover this as described in Round 7 details.

**Round 2 details**
- **Registry**: no unregister path in this ticket (a page has at most two inits); later tickets may add one.
- **Native vs wasm**: the cache is a generic struct over a measurer trait/closure, unit-tested natively with a mock (`cargo test -p wasmchart-wasm`); the `#[wasm_bindgen]` snippet import and `JsTextMeasure` are gated with `cfg(target_arch = "wasm32")`.
- **AFM tests**: unit tests inside `crates/wasmchart-core/src/text/fixed.rs`; the 1e-4 tolerance is absolute.
- **Test font**: subset with `pyftsubset` to U+0020–007E, WOFF2; the command is recorded in a README next to the font; no build step.
- `Font` is WART-16's `{ family: String, size: f32, weight: u16, italic: bool }`. `fixture_text_width` exists only under `fixtures` (X15). `fontsReady()` is not tested beyond the Node import test. Firefox/WebKit results are non-gating (X13); the 1 px tolerance is unchanged.

**Round 3 details**
- **Snippet check**: after `pnpm build`, grep `dist/*.js` for the measure function. If it is inlined, no build-script change. If `dist/` imports a `snippets/...` path that is missing, add the copy step and a `check-dist.mjs` assertion that the file exists.
- `fixture_text_width` and `text_measure_invalidate` are exported from both `canvas.test.js` and `gpu.test.js`; the spec parametrises over both packages. The 1 px tolerance is checked on the Playwright Ubuntu image; Firefox/WebKit mismatches are non-gating (X13).

**Round 4 details**
- `loadingdone` assertions stay strict (exactly once); a Firefox/WebKit miscount is non-gating (X13), with no spec workaround.
- The `−12.5` test string uses U+2212 exactly as written; `FixedMetrics` gives it 556. A non-BMP character counts as one `char` at 556. No kerning; `FixedMetrics` ignores `font.family`.
- The spec imports `fonts.ts` from source through the X15 page's Vite server and calls the raw glue's `text_measure_invalidate()` itself. The load path's call to `registerInvalidate` is unit-tested with a stub glue object. The post-build snippet grep is done once by hand, its result recorded in the PR.

**Round 5 details**
- **Unit tests (C1)**: Vitest, Node environment, run by the root `pnpm test`. The `fonts.ts` registry tests live in `packages/api/tests/text/fonts.test.ts` and the stub-glue `init()` test in `packages/api/tests/init.test.ts` (create it, or add to it if WART-5 already made it). `document.fonts` is faked with a hand-rolled stub: `globalThis.document = { fonts }`, where `fonts` is an `EventTarget` (so `addEventListener` / `removeEventListener` calls can be spied on and `loadingdone` dispatched with `fonts.dispatchEvent(new Event('loadingdone'))`); remove the stub after each test. No jsdom or happy-dom. Paths follow X12's root Vitest include (`packages/*/tests/**/*.test.ts`).
- **Late-load test (C2)**: the font string uses the bare family `WcTest` (e.g. `400 16px WcTest`), so the pre-load width comes from the browser's default font. The only assertion on width is `widthAfter !== widthBefore`.
- The Rust cache test uses a mock measurer and the 10,000 cap, so it does not need the wasm32 target.
- The post-build snippet grep is recorded in the PR description. If `snippets/` is missing from `dist/`, add the copy step and the `check-dist.mjs` assertion.
- Firefox and WebKit failures of the 1 px or exactly-once assertions are noted in the PR and do not block the merge (X13).
- `pnpm check:ssr` is the only Node-import check; no new script is added.

**Round 6 details**
- **Where registration happens (B1)**: in WART-5's shared load path, inside `Loader.load()`'s continuation on the shared instantiation promise, exactly once per instance (the promise is memoised, so repeated `init()` / `load()` / `loadWasm()` calls do not register again). A page that only calls `createChart` therefore also registers. `init()` itself has no registration code.
- **`Glue` type**: WART-5's `type Glue` gains `text_measure_invalidate(): void` next to `default(...)`. Existing stub glues in WART-5's `loader.test.ts` and WART-9's `init-gpu.test.ts` fake glue need this method added (a no-op `vi.fn()`) if they no longer type-check.
- **`init.test.ts`**: with a stub glue whose `text_measure_invalidate` is a `vi.fn()` and `wasm` passed as an `ArrayBuffer` holding the minimal valid empty module (Round 8 details; nothing fetched), call `init()` twice and assert exactly one registration (spy on `registerInvalidate`, or dispatch one `loadingdone` on the `document.fonts` stub and assert the stub's `text_measure_invalidate` was called once).
- **Test font URL (C1)**: the late-load test loads the font from `/packages/api/tests/fixtures/fonts/<file>.woff2`, served by the X15 fixture page's Vite server (`server.fs.allow` = repo root). No config change.

**Round 7 details**
- **Lifecycle tests (B1, option a)**: every listener-lifecycle test in `packages/api/tests/text/fonts.test.ts` gets a fresh `fonts.ts` module (`vi.resetModules()`, then `await import(...)`), because the registry is module-level and has no unregister path. "Removed when both are empty" and "re-attach" are tested with subscribers only and no instance registered. With an instance registered, the test asserts the listener stays attached after the last unsubscribe. No new exports (no reset or unregister helper) are added for tests.
- **Errors in callbacks (C1)**: on `loadingdone`, each registered invalidate and each subscriber is called inside its own try/catch; a throw is reported with `console.error` and the remaining calls continue. Not tested.
- **Subscriptions (C2)**: the same callback subscribed twice is two subscriptions (no deduplication) and is called twice per event. Calling an unsubscribe function a second time is a no-op.
- **`fontsReady` (C3)**: resolves immediately only when `document` or `document.fonts` is absent; otherwise returns `document.fonts.ready`.
- **Assumptions confirmed in round 7**:
  - The 1 px comparison is pass/fail on the Playwright Ubuntu image in the two Chromium projects (`chromium-webgpu`, `chromium-webgl2`); Firefox/WebKit stay non-gating (X13).
  - WART-56's `fixtures` feature and `<pkg>.test.js` glue, the X15 fixture page, and WART-5's `createLoader` / `Loader.load()` exist as described. If any is missing, *If something unforeseen comes up* applies.
  - A non-finite or ≤ 0 font size returns 0 in both `FixedMetrics` and `JsTextMeasure`.
  - The `JsTextMeasure` cache key formats `size` with Rust's `{}` (e.g. `12`, `11.5`).
  - One `minor` changeset naming only `@wasmchart/canvas` and `@wasmchart/gpu` (X12).

**Round 8 details**
- **`init.test.ts` wasm (C1)**: `wasm` is an `ArrayBuffer` holding the minimal valid empty module, the 8 bytes `00 61 73 6d 01 00 00 00` (`new Uint8Array([0x00,0x61,0x73,0x6d,0x01,0x00,0x00,0x00]).buffer`). If WART-5's `loader.test.ts` already has a helper for this, reuse it instead. The stub glue's `default()` resolves as a no-op.
- **Assumptions confirmed in round 8**:
  - The cache test is native and generic: the cache is a generic struct over a measurer, tested with a mock under `cargo test -p wasmchart-wasm`.
  - `JsTextMeasure` and the wasm-bindgen measure snippet are gated with `cfg(target_arch = "wasm32")`.
  - Registration happens only in the `Loader.load()` continuation; `init()` and `loadWasm()` have no registration code of their own.

## API
Internal (`packages/api`, `wasmchart-wasm`). No public exports. Adds a few hundred bytes to both wasm files; no per-chart trimming impact.

## Acceptance criteria
- [ ] `cargo test -p wasmchart-core` and `cargo test -p wasmchart-wasm` pass: `FixedMetrics.width("Hello", 12px regular)` is within 1e-4 of 27.336 (= (722+556+222+222+556)/1000·12, computed as integer sum, then `(sum as f32) / 1000.0 * size`), bold table used at weight 600, non-ASCII uses 556, empty string 0.
- [ ] Browser spec `packages/api/tests/browser/text.spec.ts` (X15 fixture page, raw exports from the `<pkg>.test.js` glue): for 4 font specs (12px 400 and 14px 600 in the P7 stack `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`, 16px 700 `serif`, 11px 400 italic `monospace`) × these 10 strings: `0`, `123456789`, `1,000,000`, `−12.5`, `Response time (ms)`, `Jan 2026`, `Ångström café`, `数据图表`, `W`, `` (empty), the `fixture_text_width` results are within **1 px** of `span.getBoundingClientRect().width` for a span with the same `font`, `white-space: pre`.
- [ ] Same spec file: the page measures `Hello 123` with the bare family `WcTest` (the Noto Sans subset, no fallback list in the font string) before it is loaded, then adds and loads it (`const face = new FontFace('WcTest', 'url(...)'); document.fonts.add(face); await face.load();`); the spec's `onFontsChanged` callback calls the raw module's `text_measure_invalidate()` (the raw glue is not in the loader's registry) before re-measuring; the `onFontsChanged` callback fires exactly once and the width for the same string changes (asserted only as `widthAfter !== widthBefore`; no particular fallback font is assumed).
- [ ] `pnpm test` (root Vitest) passes `packages/api/tests/text/fonts.test.ts` (listener lifecycle, each test on a fresh `fonts.ts` via `vi.resetModules()` and a dynamic import: attach on first register; attach on first subscribe; with subscribers only and no instance registered, removed after the last unsubscribe and re-attached on the next subscribe; with an instance registered, still attached after the last unsubscribe; and once-per-event ordering: every registered invalidate, then every subscriber) and `packages/api/tests/init.test.ts` (with a stub glue, calling `init()` twice registers the stub's `text_measure_invalidate` exactly once).
- [ ] `pnpm build` then `pnpm check:ssr` and `scripts/check-dist.mjs` pass with the snippet.
- [ ] `pnpm check:ssr` (WART-5's `scripts/ssr-import-check.mjs`, already run in CI by WART-10) still passes. No new file and no CI edit.

## Testing
Native `cargo test`. Vitest unit tests for `fonts.ts` and `init()` run by `pnpm test`, using a hand-rolled `document.fonts` stub (see Round 5 details). Browser spec `packages/api/tests/browser/text.spec.ts`, run in the four root Playwright projects `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit` (T1, root `playwright.config.ts` from WART-10); `firefox` and `webkit` are non-gating until WART-51 (X13). The test font is a subset of an OFL-licensed font committed under `packages/api/tests/fixtures/fonts/` with its licence file.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Rustdoc/TSDoc on the trait, `FixedMetrics` (source of the table) and `onFontsChanged`
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Core free of web deps? → A: Yes; the browser implementation lives in the wasm crate. (repo: docs/decisions.md D1)
- Q: Server-safe import? → A: Yes; the canvas used for measuring is created lazily on first measure. (repo: docs/decisions.md D10)
- Q: Can we rely on OffscreenCanvas? → A: Yes, it is in the required browser baseline. (repo: docs/decisions.md D5)
- Q: Which browsers? → A: Baseline is the last two Chrome, Edge, Firefox, Safari incl. iOS (D5); CI runs Playwright Chromium, Firefox and WebKit on every PR, real Safari/iOS and previous versions via the manual release checklist. (repo: docs/decisions.md D5/D20)
- Q: Default font for measuring in tests? → A: The theme font stack `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` is one of the measured specs in the browser test. (repo: docs/decisions.md P7)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Native metrics source? → A: Adobe Core 14 Helvetica AFM tables (freely redistributable). (author)
- Q: Text height? → A: Not measured; the em box (`font.size`) is used everywhere. (author)
- Q: Where do browser specs live and which projects run them? → A: One root `playwright.config.ts` (WART-10) with exactly four projects; specs under `packages/*/tests/**/*.spec.ts`, `examples/**/tests/**/*.spec.ts` or `tests/browser/**`; no ticket adds projects; specs parametrise over package; the gpu package uses `backend: 'auto'` so the backend follows the project. (repo: docs/decisions.md T1)
- Q: Are Firefox/WebKit failures blocking? → A: Not until WART-51 merges; those jobs run but are non-gating. (repo: docs/decisions.md X13)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Which wasm do browser tests load? → A: The test build `packages/conformance/wasm/{canvas,gpu}.test.wasm` (feature `fixtures`, built by `pnpm build:wasm:test`, from WART-56), loaded by importing its `<pkg>.test.js` glue on the X15 fixture page for raw `fixture_*` exports; public-API tests use the page's glue alias and `init({ wasm })` (X7). (repo: docs/decisions.md X7, X15)
- Q: How do fonts.ts and measure.ts reach the wasm instances (B1)? → A: Module-level registry of each `init()`'s invalidate function; the measure function is a wasm-bindgen snippet (see round 2). (repo: docs/decisions.md X14, junior default)
- Q: How does the spec call raw fixture exports (B2)? → A: Through the X15 fixture page and `<pkg>.test.js` glue. (repo: docs/decisions.md X15)
- Q: AFM table source (B3)? → A: Hand-transcribed from the Adobe Core 14 AFM files into `const [u16; 95]` arrays, source and licence cited in a header comment. (author)
- Q: Exact width comparison (B4)? → A: Integer sum, `/1000*size`, compare to 1e-4. (repo: docs/decisions.md X14, junior default)
- Q: CI fonts (B5)? → A: Playwright Ubuntu image; keep 1 px; non-Chromium failures non-gating. (repo: docs/decisions.md X14, junior default)
- Q: Test font and load trigger (B6)? → A: A small OFL subset of Noto Sans (Latin + digits) with its OFL licence file, loaded via `new FontFace().load()` + `document.fonts.add`. (author)
- Q: Cache, edge inputs, missing OffscreenCanvas, cap behaviour, listener lifecycle, Node test location (C1–C6)? → A: As in *Implementation details (round 1)* and the acceptance criteria. (repo: docs/decisions.md X14, junior default)
- Q: How does the wasm get the JS measure function with raw test glue (round 2 B1)? → A: A wasm-bindgen snippet, `#[wasm_bindgen(module = "/js/measure.js")]`, file `crates/wasmchart-wasm/js/measure.js`; `packages/api/src/text/` keeps only the font-change registry. (author)
- Q: Font-load trigger and stale raw cache (round 2 B2)? → A: `add()` then `load()`; the spec's callback calls the raw module's `text_measure_invalidate()`. (author, junior default)
- Q: Unregister, cfg gating, AFM test location, Node test script, font subsetting (round 2 C1–C5)? → A: As in *Round 2 details* and the acceptance criteria. (repo: docs/decisions.md X14, junior default)
- Q: Changeset? → A: One `minor` changeset naming both packages. (repo: docs/decisions.md X12)
- Q: Registration function and caller (round 3 B1)? → A: Internal `registerInvalidate(fn)` in `fonts.ts`, called by WART-5's `init()`, edited in this PR. Superseded in round 6: called from the shared load path. (author, junior default)
- Q: Is `fonts.ts` re-exported; how to decide on copying `snippets/` (round 3 C1, C2)? → A: Imported by the shared load path only (round 6; was `init()`); grep `dist/` after build as in *Round 3 details*. (junior default)
- Q: Who creates `node-import.mjs` (round 4 B1)? → A: Nobody; dropped. The criterion is `pnpm check:ssr` (WART-5's script, already in CI via WART-10). (author)
- Q: When is the `loadingdone` listener attached (round 4 B2)? → A: On the first `registerInvalidate` or first subscription; removed only when there are no subscribers and no registered instances. (author)
- Q: Non-Chromium `loadingdone` counts, U+2212 (round 4 C1, C2)? → A: Strict assertion, non-gating elsewhere; U+2212 as written. (junior default)
- Q: Where do the `fonts.ts` unit tests live and what runs them (round 5 C1)? → A: Vitest, run by `pnpm test`, with a hand-rolled `document.fonts` `EventTarget` stub; registry tests in `packages/api/tests/text/fonts.test.ts`, the stub-glue `init()` test in `packages/api/tests/init.test.ts`; an acceptance criterion that they pass. (author; paths moved from `src/` to `tests/` in drafting to match X12's Vitest include)
- Q: Family string in the late-load test (round 5 C2)? → A: Bare `WcTest`; assert only `widthAfter !== widthBefore`. (author)
- Q: Round 5 assumptions (unit tests in scope and gating; mock-measurer cache test; snippet grep in the PR; Firefox/WebKit non-gating; `check:ssr` only)? → A: Correct as stated. (author)
- Q: Where is `registerInvalidate` called (round 6 B1)? → A: In WART-5's shared load path, in the `Loader.load()` continuation, exactly once per instance when the shared instantiation promise resolves, so `createChart`-only pages register too; `Glue` gains `text_measure_invalidate`; `init.test.ts` calls `init()` twice and asserts one registration. (author)
- Q: How is the test font served (round 6 C1)? → A: From `/packages/api/tests/fixtures/fonts/` by the X15 fixture page server (`server.fs.allow` = repo root); no config change. (author)
- Q: How are listener-lifecycle tests isolated given no unregister path (round 7 B1)? → A: Option (a): fresh `fonts.ts` per test via `vi.resetModules()` and dynamic import; removal and re-attach tested with subscribers only; with an instance registered the listener stays after the last unsubscribe; no unregister path and no new exports. (author)
- Q: A callback throws during `loadingdone` (round 7 C1)? → A: try/catch around each call, `console.error`, continue; no test. (junior default)
- Q: Duplicate subscriptions and double unsubscribe (round 7 C2)? → A: Not deduplicated; a second unsubscribe is a no-op. (junior default)
- Q: When does `fontsReady` resolve immediately (round 7 C3)? → A: Only when `document` or `document.fonts` is absent; otherwise it returns `document.fonts.ready`. (junior default)
- Q: Round 7 assumptions (1 px pass/fail on Ubuntu in the two Chromium projects; WART-56/X15/WART-5 pieces exist, else D12; size ≤ 0 or non-finite → 0 in both measurers; cache key size via Rust `{}`; one `minor` changeset naming both packages)? → A: Correct as stated. (author)
- Q: What `wasm` does `init.test.ts` pass (round 8 C1)? → A: An `ArrayBuffer` of the 8-byte empty module `00 61 73 6d 01 00 00 00`, or WART-5's existing helper if `loader.test.ts` has one; the stub glue's `default()` resolves as a no-op. (junior default)
- Q: Round 8 assumptions (native generic cache test; `JsTextMeasure` and snippet `cfg(target_arch = "wasm32")`; registration only in the `Loader.load()` continuation)? → A: Correct as stated. (author)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- Plan risk: "Fonts loading after first layout cause layout shift; WART-17 needs a re-layout path." This ticket provides the path; chart handles use it.
- The plan says "a hidden 2D context"; an `OffscreenCanvas` context is used because it needs no DOM insertion and is safe to create lazily.
- This PR also changes WART-4's build script (copying `snippets/` into each package's `dist/`) and `scripts/check-dist.mjs`, if the packed glue is not bundled.
- This PR also changes WART-5's shared load path and Glue type: `Loader.load()` calls `registerInvalidate` from `fonts.ts` once per instance, and `Glue` gains `text_measure_invalidate`.

## Grooming log

### Round 1
- B1 wiring → module registry (junior default)
- B2 export access → X15 (repo)
- B3 AFM table → hand-transcribed const arrays (author)
- B4 comparison → 1e-4 (junior default)
- B5 CI fonts → junior guess (junior default)
- B6 test font → Noto Sans OFL subset via FontFace (author)
- C1–C6 → junior guesses (junior default)

### Round 2
- B1 → wasm-bindgen snippet `js/measure.js` (author)
- B2 → add() then load(); spec calls raw invalidate (author)
- C1–C5 → junior guesses (junior default)
- Global: changeset (X12); acceptance commands run whole crates
- Coordinator: snippet packaging criterion (`pnpm build`, `check:ssr`, `check-dist.mjs`) and the conditional WART-4 build-script Scope line added (author)

### Round 3
- B1 registration → `registerInvalidate`, WART-5 `init()` edited (author)
- C1, C2 → junior guesses (junior default)

### Round 4
- B1 → node-import.mjs dropped; `pnpm check:ssr` criterion (author)
- B2 → listener attach/remove rule and unit test updated (author)
- C1, C2 → junior guesses (junior default)

### Round 5
- C1 unit tests → Vitest via `pnpm test`, hand-rolled `document.fonts` EventTarget stub, criterion added; files under `packages/api/tests/` (X12 include) rather than `src/`. (author; drafting correction)
- C2 → bare `WcTest`, assert only `widthAfter !== widthBefore`. (author)
- Assumptions → confirmed, written into Round 5 details. (author)

### Round 6
- B1 registration → WART-5's shared load path, once per instance on instantiation; `Glue` gains `text_measure_invalidate`; `init.test.ts` asserts one registration after two `init()` calls; Notes updated. (author)
- C1 font URL → `/packages/api/tests/fixtures/fonts/` via the X15 page server; no config change. (author)

### Round 7
- B1 lifecycle tests → option (a): `vi.resetModules()` + dynamic import per test; removal/re-attach with subscribers only; registered instance keeps the listener; no unregister path, no new exports; criterion reworded. (author)
- C1 throwing callback → try/catch, `console.error`, continue; untested. (junior default)
- C2 → no dedup; second unsubscribe is a no-op. (junior default)
- C3 `fontsReady` → immediate only without `document`/`document.fonts`, else `document.fonts.ready`. (junior default)
- Assumptions → supplied by the coordinator after the round-7 report was missing; confirmed and written into Round 7 details. (author)

### Round 8
- C1 `init.test.ts` wasm → 8-byte empty module as an `ArrayBuffer` (or WART-5's helper); stub `default()` no-op. (junior default)
- Assumptions → confirmed, written into Round 8 details. (author)

### Round 9: READY
