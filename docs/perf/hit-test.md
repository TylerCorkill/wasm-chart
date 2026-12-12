# Hit-test index speed (WART-16)

Mean time per query on the Flatbush-style `HitIndex` over 100,000 indexed marks (10 paths x 4,000
vertices, 30,000 points, 30,000 rects, in 2000x1000 CSS px; positions from the shared seed-42
generator; 1,000 uniform query points, cycled). Budget: under 1 ms per query (D17). This is a note, not
a CI guard.

Reproduce: `scripts/perf/hit-test.sh` (runs `cargo bench -p wasmchart-core --bench hit_test`
and prints criterion's mean point estimate). Rows are added by hand.

| date       | machine     | query                   | mean    |
| ---------- | ----------- | ----------------------- | ------- |
| 2026-12-11 | Apple M1 Max | `nearest` (max_dist 20) | 0.50 us |
| 2026-12-11 | Apple M1 Max | `inside`                | 1.87 us |

## Chart hit rules (WART-38)

Mean time per `BuiltChart::hit` call on a built 640x400 chart (the cost of one hover hit-test
inside wasm, before the result is turned into a JS object), 1,000 uniform pointer positions inside
the plot rect, cycled; seed 42. Same bench file, group `hit_test_chart`; `scripts/perf/hit-test.sh`
prints these too. No wall-clock assert in tests (X5).

- `line_10x10k`: line chart, 10 series x 10,000 points (a binary search per series, one item per series).
- `histogram_1000_bins`: histogram, 1,000 bins over 100,000 values.

| date       | machine      | chart                 | mean     |
| ---------- | ------------ | --------------------- | -------- |
| 2026-12-12 | Apple M1 Max | `line_10x10k`         | 2.49 us  |
| 2026-12-12 | Apple M1 Max | `histogram_1000_bins` | 0.048 us |
