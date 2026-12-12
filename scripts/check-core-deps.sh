#!/usr/bin/env bash
# Fails if wasmchart-core depends (directly or transitively, default features: the optional `ts` feature brings wasm-bindgen on purpose) on web-sys,
# js-sys or wasm-bindgen, for the wasm32 build and for the host build. (Not `--target all`:
# the native-only `chrono` "clock" feature pulls iana-time-zone, whose wasm32-only
# dependencies on js-sys and wasm-bindgen are never built because chrono is itself
# `cfg(not(target_arch = "wasm32"))`.) Normal and build dependencies only;
# dev-dependencies are not checked. Fails closed if cargo tree fails.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(cargo tree -p wasmchart-core --target wasm32-unknown-unknown -e normal,build --prefix none --format '{p}')"
out+=$'\n'"$(cargo tree -p wasmchart-core -e normal,build --prefix none --format '{p}')"
if grep -Eq '^(web-sys|js-sys|wasm-bindgen) ' <<<"$out"; then
  echo "wasmchart-core must not depend on web-sys, js-sys or wasm-bindgen:"; grep -E '^(web-sys|js-sys|wasm-bindgen) ' <<<"$out"; exit 1
fi
echo "ok: wasmchart-core has no web dependencies"
