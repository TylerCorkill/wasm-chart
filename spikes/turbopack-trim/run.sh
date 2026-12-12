#!/usr/bin/env bash
# WART-55: can the wasm that Turbopack emits be renamed after `next build`, with every
# reference rewritten, and still be served and loaded? Prints PASS / FAIL / SKIPPED per check
# and exits 0 once it has run to completion (a failed step is a finding, C8). Missing
# prerequisites exit 1 up front.
#
# Needs `pnpm build:wasm` to have run. Usage: bash spikes/turbopack-trim/run.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PORT=3055
SERVER_PID=""

cleanup() {
  # Only touch a server this script started (an up-front exit must not kill someone else's).
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null
    # `next start` may leave a worker holding the port.
    pkill -P "$SERVER_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

die() { echo "run.sh: $*" >&2; exit 1; }

port_in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; }

# ---- prerequisites (environment errors: exit 1) -------------------------------------------
[ -f "$ROOT/packages/canvas/wasm/canvas.wasm" ] || die "missing packages/canvas/wasm/canvas.wasm: run 'pnpm build:wasm' first"
if port_in_use; then die "port $PORT is already in use: stop whatever holds it (lsof -nP -iTCP:$PORT -sTCP:LISTEN) and rerun"; fi

cd "$ROOT" || exit 1
pnpm install --frozen-lockfile || die "pnpm install --frozen-lockfile failed"
pnpm --filter @wasmchart/canvas build || die "building @wasmchart/canvas failed"
[ -f "$ROOT/packages/canvas/dist/canvas.wasm" ] || die "missing packages/canvas/dist/canvas.wasm after the build"
cd "$HERE" || exit 1
pnpm exec playwright install chromium || die "could not install Playwright Chromium"

# ---- checks (findings: PASS / FAIL / SKIPPED, exit 0) --------------------------------------
pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; }
skip() { echo "SKIPPED (dependency failed): $1"; }

BUILD=fail REWRITE=fail SERVER=fail

rm -rf .next rewrite-result.json
if pnpm exec next build --turbopack; then BUILD=pass; pass "build (next build --turbopack)"; else fail "build (next build --turbopack)"; fi

if [ "$BUILD" = pass ]; then
  if node rewrite.mjs; then REWRITE=pass; pass "rewrite (wasm moved, references rewritten)"; else fail "rewrite (wasm moved, references rewritten)"; fi
else
  skip "rewrite"
fi

if [ "$REWRITE" = pass ]; then
  # Run next directly (not through `pnpm exec`) so SERVER_PID is the server itself and the trap can kill it.
  node node_modules/next/dist/bin/next start -p "$PORT" >"$HERE/.next-start.log" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 60); do
    if port_in_use; then SERVER=pass; break; fi
    kill -0 "$SERVER_PID" 2>/dev/null || break
    sleep 0.5
  done
  if [ "$SERVER" = pass ]; then pass "next start (port $PORT)"; else fail "next start (port $PORT), see spikes/turbopack-trim/.next-start.log"; fi
else
  skip "next start"
fi

if [ "$SERVER" = pass ]; then
  node check.mjs || fail "check.mjs crashed (a finding; see output above)"
else
  skip "chart draws"
  skip "new name requested"
  skip "old URL 404 from next start"
fi

if [ "$REWRITE" = pass ]; then
  OLD="$(node -p "require('./rewrite-result.json').old")"
  # Everything under .next except the paths rewrite-result.json lists as excluded.
  EXCLUDES="$(node -p "require('./rewrite-result.json').excluded.map((p) => '--exclude-dir=' + p.replace(/^\.next\//, '').replace(/\/$/, '')).join(' ')")"
  # shellcheck disable=SC2086
  LEFT="$(grep -rlF $EXCLUDES -- "$OLD" .next 2>/dev/null || true)"
  if [ -z "$LEFT" ]; then
    pass "no file under .next (outside the excluded paths) contains the old name"
  else
    fail "files still containing the old name:"
    echo "$LEFT"
  fi
else
  skip "no file under .next contains the old name"
fi

exit 0
