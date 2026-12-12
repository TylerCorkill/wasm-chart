---
id: WART-14
title: Add time scale with calendar ticks and date formatting
status: ready
groomed: 2026-12-11, 4 rounds
tracker: https://linear.app/theboiler/issue/WART-14
depends-on: [WART-3, WART-4, WART-5, WART-10, WART-13, WART-56]
---

## Why
Line charts over time (the plan's main example is p95 latency over time) need ticks on calendar boundaries (midnight, the 1st of the month, Jan 1) and short date labels, in the viewer's local time by default or UTC when asked. Solved when ticks and labels for domains from milliseconds to decades match a reference, in both UTC and a DST-observing zone.

## Scope
**In scope**
- `crates/wasmchart-core/src/scale/time/{mod.rs, intervals.rs, format.rs, zone.rs}`.
- `TimeZone` trait and implementations: `Utc`, `FixedOffset` (tests), `NativeLocal` (`cfg(not(target_arch = "wasm32"))`, via `chrono::Local`).
- `crates/wasmchart-wasm/src/zone.rs`: `JsLocal` implementing `TimeZone` with `js_sys::Date` (`getTimezoneOffset` for a given instant), plus `fixture_zone_offset_ms(utc_ms: f64) -> f64` under the `fixtures` feature (WART-56) for the browser test.
- Fixtures from `d3-scale` `scaleTime`/`scaleUtc` via `scripts/gen-time-fixtures.mjs`, run with `TZ=UTC` and `TZ=America/New_York`, written to `crates/wasmchart-core/tests/fixtures/scale/time-{utc,new-york}.json`.

**Out of scope**
- Reading `x.utc` from the spec (validated in WART-12; wired by the line chart, WART-29/30).
- Tick count from axis length and overlap avoidance (WART-19).
- Time zones other than local and UTC (no named-zone option in the MVP).
- Locale-aware or 24-hour labels (P2: English, 12-hour, no `Intl` in 0.1).

## Behaviour
```rust
pub trait TimeZone { fn offset_ms(&self, utc_ms: f64) -> f64; } // local = utc + offset
pub struct TimeScale<Z: TimeZone> { .. } // implements ContinuousScale from WART-13
impl<Z: TimeZone> TimeScale<Z> { pub fn new(domain_ms: [f64; 2], range: [f64; 2], zone: Z) -> Result<Self, ScaleError>; }
```
- Domain is epoch milliseconds (UTC instants), range CSS px. `map` is linear in ms.
- **Intervals** (d3's list): 1, 5, 15, 30 s; 1, 5, 15, 30 min; 1, 3, 6, 12 h; 1, 2 d; 1 week (Sunday start); 1, 3 months; 1 year. Spans under 1 s use WART-13's linear ticks on ms. Spans over the year interval use yearly ticks with 1-2-5 multiples of years. Interval chosen as d3 does (bisect on target step = span / count).
- Calendar arithmetic happens in local fields (zone offset applied), then converts back to UTC using the offset at the candidate instant; on a DST gap a non-existent local midnight moves forward to the first valid instant; on overlap the earlier instant is used (d3 behaviour).
- `nice()` rounds the domain to the chosen interval.
- **Labels**: d3's multi-scale English defaults, fixed in Rust (no `Intl`), 12-hour clock. Each tick picks the first format whose boundary it is not on, as d3's `multiFormat` does: `.%L` (`.250`) below a second, `:%S` (`:45`) below a minute, `%I:%M` (`12:30`) below an hour, `%I %p` (`12 PM`) below a day, `%a %d` (`Thu 12`) below a week (non-Sunday days), `%b %d` (`Mar 12`) below a month, `%B` (`March`) below a year, `%Y` (`2026`). English month/day names; `%I` is zero-padded (`03 PM`) exactly as d3. Labels are computed in the scale's zone (local or UTC).
- Edge cases: domain `[t, t]` → nice expands by ±1 s (author); non-finite → `NonFiniteDomain`; domains outside ±8.64e15 ms (JS Date range) → `NonFiniteDomain`.
- Tests run with `TZ=UTC` (D6) except the explicit New York cases, which use a `FixedRules` test zone built from `chrono-tz` (dev-dependency) so they do not depend on the machine's TZ.

**Implementation details (round 1)**
- **Calendar maths**: own days-from-civil / civil-from-days (Howard Hinnant's algorithms) over `i64` in `zone.rs`/`intervals.rs`. `chrono` is used only inside `NativeLocal` (`default-features = false, features = ["clock"]`, under `cfg(not(target_arch = "wasm32"))`); `chrono-tz` is a dev-dependency only. Versions pinned per C4.
- **Fixtures**: each case `{ "name", "zone": "UTC" | "America/New_York", "count", "domainMs": [a, b], "ticks": [{ "value", "label" }], "nice": [a', b'] }`. Start instants: 2026-01-01T12:34:56.789Z plus the case's duration; the DST cases are 24 h domains starting at New York local midnight of 2026-03-08 and 2026-11-01. The generator script is committed with exact `d3-scale`/`d3-time` pins; CI needs no Node for this test; regeneration documented in the script header.
- **Sub-second spans**: tick values from WART-13's linear ticks on ms, labelled with d3's `multiFormat` like every other tick (`.%L` is the fallback for ticks not on a second boundary; a tick on a whole second gets `:%S` or higher). **Over a year**: ticks on years divisible by the step (d3 `year.every(k)`), labelled `%Y`; years outside 0–9999 print as plain signed integers (`-44`, `12345`).
- **Edges**: ticks ascending (also for reversed domains), domain bounds inclusive; `[t, t]` → no ticks and `map` returns the range midpoint; `count == 0` → no ticks; `nice(count)` uses the same interval selection as `ticks(count)`.
- **Label details**: `%d` and `%I` zero-padded; `%a %d` only for non-Sunday days (Sundays fall through to `%b %d`); `%p` is `AM`/`PM`, midnight/noon `12 AM`/`12 PM`; ticks on a higher boundary use the higher format (Jan 1 → `2026`, the 1st → `March`), checked with zone-local fields. No public format function for arbitrary instants (tooltip formatting is WART-38's).
- **JsLocal**: `offset_ms = -getTimezoneOffset() * 60000`, using the value as returned (fractional historical minutes kept).
- **New York tests**: a tests-only `FixedRules` zone (from `chrono-tz`) covers the New York fixtures in the normal `TZ=UTC` run. `crates/wasmchart-core/tests/time_local.rs` is a second, independent check with `NativeLocal`; this PR adds a CI step `TZ=America/New_York cargo test -p wasmchart-core --test time_local` to the `rust` job. Both must pass. If chrono-tz tzdata differs from Node's for a fixture, pin the Node and chrono-tz versions and note it in the PR.

**Round 2 details**
- **`time_local` under other zones**: `time_local.rs` reads `TZ` at start; if it is not `America/New_York` it prints a skip notice and returns (passes), so default `cargo test` runs stay green. In the dedicated CI step (`TZ=America/New_York`), a mismatch fails. No `std::env::set_var`.
- **Degenerate `nice`**: `[t, t]` → exactly `[t − 1000, t + 1000]`, no further rounding; reversed domains stay reversed.
- **Derives/bounds**: `TimeScale<Z: TimeZone + Clone>`; `TimeScale`, `Utc`, `FixedOffset`, `NativeLocal` and `JsLocal` (unit struct) derive `Debug, Clone, PartialEq`.
- **Fixture domains**: `[start, start + duration]` with start 2026-01-01T12:34:56.789Z for every non-DST case. Generated with the current Node LTS, version recorded in the generator header. The UTC run writes `time-utc.json`, the New York run `time-new-york.json` (`zone: "America/New_York"`); both include the DST-day cases.
- **`JsLocal`**: `#[allow(dead_code)]` with a comment that WART-29/30 wire it; `fixture_zone_offset_ms` calls `JsLocal.offset_ms`.
- `Tick.value` is epoch ms as f64; `ticks()` returns `Vec<Tick>`. `ScaleError` unchanged; domains outside ±8.64e15 reuse `NonFiniteDomain`. `map` is plain linear extrapolation, `invert` its inverse.
- `ticks(count)` follows d3-scale's `tickInterval` bisect (closer neighbour by ratio; ms linear ticks below the first interval). Weeks start on Sunday in the scale's zone; UTC mode uses UTC fields throughout.
- The Playwright spec runs for both packages in all four projects, once per `timezoneId` (firefox/webkit non-gating, X13).

**Round 3 details**
- Instants before the epoch use floor division, so calendar fields are correct before 1970 (including year −44).
- `NativeLocal` takes its offset from `chrono::Local` at the given UTC instant.
- The Playwright spec uses the same 100-instant list for both packages and both `timezoneId` values; under `UTC` every expected offset is 0.
- `ContinuousScale` and `Tick { value: f64, label: String }` exactly as WART-13 defines them; `ticks` ascending, `nice(count) -> Self`; `nice` keeps a reversed domain reversed.

## API
Internal Rust API. The wasm crate gains `JsLocal`; no exported functions. No TS change.

## Acceptance criteria
- [ ] Fixture cases cover at least: 50 ms, 900 ms, 2 s, 90 s, 20 min, 1 h, 12 h, 3 d, 3 weeks, 4 months, 2 years, 15 years, 60 years, and the US DST days 2026-03-08 and 2026-11-01 (24 h domains), each in UTC and New York, counts 5 and 10.
- [ ] `cargo test -p wasmchart-core` passes with `TZ=UTC`: tick instants equal fixtures exactly (integer ms) and labels equal exactly.
- [ ] Browser spec `tests/browser/time-zone.spec.ts` (X15 fixture page, raw export from the `<pkg>.test.js` glue): `fixture_zone_offset_ms(t)` equals `new Date(t).getTimezoneOffset() * -60000` for 100 instants evenly spaced across 2026, run once with the page's `timezoneId` set to `America/New_York` (Playwright context option) and once with `UTC`; the spec opens the X15 fixture page, imports `/packages/conformance/wasm/<pkg>.test.js`, calls its default init with the `.test.wasm` URL and then `fixture_zone_offset_ms`, for both packages. Instants: 100 points from 2026-01-01T00:00:00Z to 2027-01-01T00:00:00Z inclusive, `floor(start + i·(end−start)/99)`.
- [ ] `utc: true` path (`Utc` zone) and local path (`NativeLocal`, checked by the dedicated CI step `TZ=America/New_York cargo test -p wasmchart-core --test time_local`) produce the UTC and New York fixtures respectively.

## Testing
Native `cargo test` (CI sets `TZ=UTC`); one test target `time_local` run with `TZ=America/New_York`. Boundary test as the Playwright spec above, run in the four root Playwright projects `chromium-webgpu`, `chromium-webgl2`, `firefox`, `webkit` (T1, root `playwright.config.ts` from WART-10); `firefox` and `webkit` are non-gating until WART-51 (X13). No wasm-bindgen-test job in M1 (WART-51 adds one).

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Rustdoc explains local vs UTC and DST handling
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Local time or UTC by default? → A: Local by default; `x: { scale: 'time', utc: true }` switches ticks and labels to UTC. Tests run with `TZ=UTC` plus explicit local-zone cases. (repo: docs/decisions.md D6)
- Q: Can core use `js_sys::Date` for local time? → A: No; core stays free of web deps (D1), so the zone is injected through `TimeZone` and the wasm crate supplies `JsLocal`. (repo: docs/decisions.md D1 / author)
- Q: Which reference? → A: d3-scale `scaleTime`/`scaleUtc` interval list and multi-format. (author)
- Q: Date label formats? → A: d3's multi-scale English defaults, fixed in Rust; 12-hour clock; no `Intl` in 0.1. (repo: docs/decisions.md P2)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Where do browser specs live and which projects run them? → A: One root `playwright.config.ts` (WART-10) with exactly four projects; specs under `packages/*/tests/**/*.spec.ts`, `examples/**/tests/**/*.spec.ts` or `tests/browser/**`; no ticket adds projects; specs parametrise over package; the gpu package uses `backend: 'auto'` so the backend follows the project. (repo: docs/decisions.md T1)
- Q: Are Firefox/WebKit failures blocking? → A: Not until WART-51 merges; those jobs run but are non-gating. (repo: docs/decisions.md X13)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Which wasm do browser tests load? → A: The test build `packages/conformance/wasm/{canvas,gpu}.test.wasm` (feature `fixtures`, built by `pnpm build:wasm:test`, from WART-56), loaded by importing its `<pkg>.test.js` glue on the X15 fixture page for raw `fixture_*` exports; public-API tests use the page's glue alias and `init({ wasm })` (X7). (repo: docs/decisions.md X7, X15)
- Q: Default test zone? → A: `TZ=UTC` (D6, X11); New York cases are explicit. (repo: docs/decisions.md D6/X11)
- Q: How does the browser spec reach `fixture_zone_offset_ms`? → A: Through the X15 fixture page importing the `<pkg>.test.js` glue directly; both packages. (repo: docs/decisions.md X15)
- Q: Calendar maths and crates (B6)? → A: Own civil-date code; chrono only in `NativeLocal`; chrono-tz dev-only. (repo: docs/decisions.md X14, junior default)
- Q: Fixture domains/schema, sub-second and multi-year labels, edges, New York test strategy, label details, JsLocal precision (B1, B3–B5, C1–C7)? → A: As in *Implementation details (round 1)*. (repo: docs/decisions.md X14, junior default)
- Q: WART-5 dependency? → A: Added (the page uses the loader's init path). (author)
- Q: `time_local` outside New York (round 2 B1)? → A: Skip notice and pass unless `TZ=America/New_York`; only the dedicated CI step checks it. (repo: docs/decisions.md X14, junior default)
- Q: Degenerate `nice`, derives, fixture domains and Node version, `JsLocal` dead code (round 2 C1–C3, C5)? → A: As in *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: Changeset (round 2 C4)? → A: One `minor` changeset naming both packages. (repo: docs/decisions.md X12)
- Q: Label of a sub-second tick on a second/minute boundary (round 3 C1)? → A: `multiFormat` for every tick; `.%L` only for ticks not on a second boundary. (junior default)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- d3-scale time: https://github.com/d3/d3-scale#time-scales ; d3-time intervals: https://github.com/d3/d3-time

## Grooming log

### Round 1
- B1 fixture domains/schema → junior guess (junior default)
- B2 export access → X15 page; WART-5 added to depends-on (repo: X15 / author)
- B3 ms/year labels → junior guess (junior default)
- B4 edges → junior guess (junior default)
- B5 NY test strategy → junior guess incl. CI step (junior default)
- B6 calendar maths/crates → own code, chrono in NativeLocal only (junior default)
- C1–C7 → junior guesses (junior default)

### Round 2
- B1 time_local skip → junior guess (junior default)
- C1–C3, C5 → junior guesses (junior default)
- C4 / global → changeset (X12); acceptance command plain `cargo test -p wasmchart-core`

### Round 3
- C1 sub-second labels → multiFormat everywhere (junior default)
- Assumptions made explicit (pre-epoch floor division, NativeLocal offset, spec instants, trait use)

### Round 4: READY
