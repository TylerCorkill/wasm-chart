#!/usr/bin/env bash
# Runs the hit-test criterion bench (100,000 indexed marks) and prints the mean per query.
# Prints only; the numbers are recorded by hand in docs/perf/hit-test.md (D17).
set -euo pipefail
cd "$(dirname "$0")/../.."
cargo bench -p wasmchart-core --bench hit_test
echo
echo "Mean per query (100,000 indexed marks, 2000x1000 CSS px, seed 42):"
for q in nearest inside; do
  f="target/criterion/hit_test/$q/new/estimates.json"
  node -e '
    const e = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    console.log(process.argv[2].padEnd(8), (e.mean.point_estimate / 1000).toFixed(2), "us");
  ' "$f" "$q"
done
echo
echo "Mean per BuiltChart::hit (640x400 chart, WART-38):"
for q in line_10x10k histogram_1000_bins; do
  f="target/criterion/hit_test_chart/$q/new/estimates.json"
  node -e '
    const e = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    console.log(process.argv[2].padEnd(22), (e.mean.point_estimate / 1000).toFixed(3), "us");
  ' "$f" "$q"
done
