# Spike: Binaryen trimming of wasm-bindgen output (WART-6)

**Result: trimming works.** Removing one per-chart `*_build` export from the wasm-bindgen output with Binaryen's `wasm-metadce` deletes that export's code. The **unmodified** wasm-bindgen glue then loads the trimmed module and runs the export that was kept, in Node and in headless Chromium. Custom glue generation is not needed for M4. One constraint matters: **root every export except the removed ones**. An explicit "keep list" (Run B) silently breaks error handling (see below).

Reproduce with `pnpm spike:trim` (needs the wasm-bindgen CLI from the README and `pnpm exec playwright install chromium`). CI runs it in the `build` job.

## Setup

- **Crate:** `spikes/trim/` (`wasmchart-spike-trim`, not published). It exports:
  - `Handle`, with `new Handle()` and `result()`.
  - `dummy_a_build(h, spec)`: sums a window of a 4 KB `u64` table, with `sqrt`/`ln`.
  - `dummy_b_build(h, spec)`: sorts and dedups a slice of a different 4 KB `u32` table.

  Both read `spec.n` through `serde-wasm-bindgen`.
- **Build:** WART-4's `buildWasm` (cargo release, `wasm-bindgen --target web`, `wasm-opt -Os`) writes `spikes/trim/out/full/`.
- **Trim:** `wasm-metadce` from the `binaryen` npm package (it ships the binary, so binaryen.js isn't needed), then `wasm-opt -Os` with the same `--enable-*` flags as `build-wasm.mjs`. The metadce graph has:
  - one node per export, with `root: true` unless the export is removed;
  - one node per import, with `root: true` and `reaches: []`.
- **Verify:** in Node, `initSync({ module })` on the unmodified glue. In the browser, `spikes/trim/browser-check.mjs` serves `spikes/trim/page/` on an ephemeral port and opens it in headless Playwright Chromium.

### Versions

| | |
|---|---|
| Node | `.nvmrc` 24 (CI); local run on Node v26.13.1 |
| rustc | 1.100.1 (20ddd0171 2026-11-25) |
| wasm-bindgen | 0.2.130 |
| Binaryen | npm `binaryen` 132.0.0, `wasm-opt version 132` / `wasm-metadce` |
| Chromium | 159.0.8154.6 (Playwright 1.65.2, `channel: 'chromium'`) |

## Results

| | raw bytes | gzip bytes (level 9) | functions | data bytes |
|---|---:|---:|---:|---:|
| full (`buildWasm` output) | 64,111 | 35,219 | 119 | 16,866 |
| **Run A**, everything rooted except `dummy_b_build` | 59,716 | **33,582** (−1,637) | 114 | 16,866 |
| Run B, explicit root list | 59,630 | 33,539 (−1,680) | 114 | 16,866 |

Script output for Run A:

```
PASS [A] dummy_b_build absent from trimmed exports
PASS [A] dummy_a_build present in trimmed exports
PASS [A] gzip 33582 B < full 35219 B (−1637 B, raw 59716 vs 64111 B)
PASS [A] dummy_a_build({"n":3}) = 12858869454 through the unmodified glue (full build: 12858869454)
PASS [A] dummy_a_build with a bad spec throws its own JsError (got Error: "bad spec: Error: missing field `n`")
PASS [A] calling dummy_b_build throws TypeError ("wasm.dummy_b_build is not a function")
PASS [browser] Chromium 159.0.8154.6: page shows {"result":12858869454}, Node result 12858869454
```

**Data segments are not shrunk.** `memory-data` is 16,866 bytes before and after, so `dummy_b`'s 4 KB table stays in the binary. `wasm-metadce` and `remove-unused-module-elements` remove functions, globals, tables and exports. They don't remove bytes from active data segments, because Binaryen can't prove that no code reads that memory. The size drop comes from code only: here 5 functions, including the sort and the `dummy_b` wrapper. In real charts most of the per-chart weight is code (transforms, layout, marks), not const tables. Large per-chart constant data should still be avoided, or kept behind code that could later move it out of the data segment.

## Answers

### Which exports must always be rooted?

The full module's exports were:

```
memory:memory, __wbg_handle_free, dummy_a_build, dummy_b_build, handle_new, handle_result,
__abort_handler:global, __instance_terminated:global, __wbindgen_malloc, __wbindgen_realloc,
__wbindgen_free, __wbindgen_externrefs:table, __externref_table_dealloc, __wbindgen_start
```

Root **every export except the `*_build` exports being removed**. These are the ones the glue uses:

- `memory`, `__wbindgen_malloc`, `__wbindgen_realloc` and `__wbindgen_free`: string and array passing.
- `__wbindgen_externrefs` (table) and `__externref_table_dealloc`: values returned to JS, including every `JsError`.
- `__wbindgen_start`: called at load.
- `handle_new`, `handle_result` and `__wbg_handle_free`: the `Handle` class.

`__abort_handler` and `__instance_terminated` are globals added by wasm-bindgen 0.2.130. The glue doesn't read them in this build, but nothing guarantees it never will, and they cost nothing. Keep them rooted.

A name-pattern list (`__wbindgen_*`/`__wbg_*`) **misses `__externref_table_dealloc`**, which has neither prefix. That is the Run B failure below.

### Is there a `__wbindgen_start` or externref table init?

Yes, both:
- **`__wbindgen_start`** is exported, and the glue's `__wbg_finalize_init` calls it on every load. It must stay.
- **`__wbindgen_init_externref_table`** is an *import* that wasm-bindgen's start code calls to fill the externref table, along with the `__wbindgen_externrefs` table export. Rooting all imports, with no edges, keeps it.

### Does the glue reference removed exports at load time?

No. At load the glue only reads `instance.exports` and calls `__wbindgen_start()`. Each exported Rust function becomes a JS wrapper that looks up `wasm.<name>` only when it is called. Removing `dummy_b_build` leaves the glue's `dummy_b_build` wrapper in place but inert; the module loads and instantiates normally. Bundlers will tree-shake that unused wrapper from apps that never import it.

### What happens when a removed export is called?

The glue wrapper calls `wasm.dummy_b_build(...)`, which is now `undefined`, so you get a `TypeError`. The message was `wasm.dummy_b_build is not a function` in Node v26.13.1 and Chromium 159. WART-43's plugins only remove exports the app never imports, so apps never hit this. A clearer message would need glue changes, which WART-43 can skip.

## Run A vs Run B

- **Exports kept:**
  - Run A keeps 13: everything except `dummy_b_build`.
  - Run B keeps 10. It drops the globals `__abort_handler` and `__instance_terminated`, and the function `__externref_table_dealloc`.
- **Size:** Run B is only 43 B gzip smaller.
- **Behaviour:** Run B breaks the error path. In Run B, `dummy_a_build(h, {})` (a bad spec, so Rust returns `Err(JsError)`) throws `TypeError: wasm.__externref_table_dealloc is not a function` instead of the real `Error: bad spec: …`. The success path still works, so a test that only checks success values would pass Run B and ship broken error reporting.

**Conclusion:** an explicit keep-list is fragile, because which helper exports the glue needs depends on the wasm-bindgen version and on which code paths run. Rooting everything except the removed `*_build` exports is correct by construction.

## Recommendation for WART-43

- **Route:** `wasm-metadce` from the root `binaryen` npm pin, then `wasm-opt -Os` with the same `--enable-*` flags as `scripts/build-wasm.mjs`. binaryen.js isn't needed.
- **Root list:** every export of the shipped module, except the `<chart>_build` exports of charts the app doesn't import. Every import is a root node with empty `reaches`. Never build the list from name patterns.
- **Glue:** ship the package's wasm-bindgen glue unchanged. Its wrappers for removed exports are harmless and tree-shake away.
- **Check in the trim step:** after trimming, instantiate with the real glue, call one kept `*_build` on both a good and a bad spec, and assert the bad spec gives the export's own error, not a `TypeError`. That catches a missing glue helper, which is what broke Run B.
- **Expected gain:** the code of removed charts only; data segments stay.

## Files

`spikes/trim/` (crate, `run.mjs`, `browser-check.mjs`, `page/`), root script `spike:trim`. `spikes/trim/out/` is gitignored.
