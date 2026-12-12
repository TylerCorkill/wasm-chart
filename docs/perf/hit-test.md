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
