# Histogram binning performance budget (WART-35)

Plan "Quality budgets": binning 1M values takes under 50 ms. D17: the budget is met when every
Chrome median below is under 50 ms on a Mac, for all six methods. Firefox and Safari are recorded,
not required. Limits and CI baselines are WART-52's (`budgets.json`); this file holds the Mac
numbers.

Reproduce: `pnpm build:wasm:test && pnpm install && node scripts/perf.mjs --mac` (see the header of
`scripts/perf.mjs` for the one-time Safari and driver setup). The script rewrites only the table
below. CI runs `node scripts/perf.mjs --ci`, which writes the `bin-1m:<method>` keys of
`.budgets/measurements.json` as a regression guard.

**What is measured.** `fixture_bench_bin(values, spec)` of the `fixtures` test wasm (release profile
and wasm-opt), on 1,000,000 N(0, 1) values (X11 generator, seed 42) in a `Float64Array`. The timed
span is the whole call from JS, so it includes the copy of the array into wasm memory (the one copy
an app pays). One page load per method; 3 warm-up calls, then 20 timed calls; median, p90 (nearest
rank), min and max. Methods: `default` (Freedman-Diaconis), `count-30`, `sturges`, `scott`,
`thresholds` (31 edges from min to max) and `width` ((max - min) / 30).

<!-- perf:table:start -->

Machine: MacBookPro18,2 (Apple M1 Max, 64 GB), macOS 27.2.1, run on 2026-12-12.

Budget: every Chrome median < 50 ms (D17). Firefox and Safari are recorded, not required.

| Browser | Method | Median ms | p90 ms | Min ms | Max ms | Chrome budget |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| Chrome 159.0.8154.58 | default | 16.10 | 16.20 | 16.00 | 16.50 | met |
| Chrome 159.0.8154.58 | count-30 | 6.30 | 6.40 | 6.10 | 6.90 | met |
| Chrome 159.0.8154.58 | sturges | 12.50 | 12.50 | 12.30 | 12.60 | met |
| Chrome 159.0.8154.58 | scott | 10.90 | 11.00 | 10.70 | 11.40 | met |
| Chrome 159.0.8154.58 | thresholds | 5.50 | 5.60 | 5.20 | 5.60 | met |
| Chrome 159.0.8154.58 | width | 8.50 | 8.80 | 8.30 | 8.90 | met |
| Firefox | default | not run | | | | |
| Firefox | count-30 | not run | | | | |
| Firefox | sturges | not run | | | | |
| Firefox | scott | not run | | | | |
| Firefox | thresholds | not run | | | | |
| Firefox | width | not run | | | | |
| Safari | default | not run | | | | |
| Safari | count-30 | not run | | | | |
| Safari | sturges | not run | | | | |
| Safari | scott | not run | | | | |
| Safari | thresholds | not run | | | | |
| Safari | width | not run | | | | |

<!-- perf:table:end -->

## Notes

**Optimised.** Profiling showed the default method (Freedman-Diaconis) was the only one near the
budget (36.5 ms median before, in Chrome on the machine above): it sorted a full copy of the 1M
values to read two quartiles. `iqr` in `crates/wasmchart-core/src/transform/bin.rs` now finds the
four order statistics it needs with `select_nth_unstable_by` (linear time, one copy), which
brings the default to about 16 ms. The other five methods were already 5 to 13 ms and are
unchanged. `bin_numpy` passes unchanged, and a unit test checks `iqr` against a sort on ties and
small sizes. Safe Rust, no new crates, no SIMD.

**Not run here.** Firefox (geckodriver exited at start-up) and Safari ("Allow remote automation"
is off; not changed, per the ticket's "not run" rule). The owner re-runs before closing M3.
