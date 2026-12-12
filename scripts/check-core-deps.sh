#!/usr/bin/env bash
# Fails if wasmchart-core depends (directly or transitively, any target, default
# features: the optional `ts` feature brings wasm-bindgen on purpose) on web-sys, js-sys or wasm-bindgen. Normal and build dependencies
# only; dev-dependencies are not checked. Fails closed if cargo tree fails.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(cargo tree -p wasmchart-core --target all -e normal,build --prefix none --format '{p}')"
if grep -Eq '^(web-sys|js-sys|wasm-bindgen) ' <<<"$out"; then
  echo "wasmchart-core must not depend on web-sys, js-sys or wasm-bindgen:"; grep -E '^(web-sys|js-sys|wasm-bindgen) ' <<<"$out"; exit 1
fi
echo "ok: wasmchart-core has no web dependencies"
