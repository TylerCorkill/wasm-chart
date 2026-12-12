#!/usr/bin/env bash
# Style values come from theme tokens (WART-20): no hex colour literals in layout or guides.
# Greps crates/wasmchart-core/src/{layout,guide} for `#rrggbb` and `0xNN`, skipping
# guide/fixture.rs and, in every other file, everything from the first `#[cfg(test)]` line on.
# Exits 0 only when nothing matches; fails closed on a missing directory or a grep error.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
status=0

for dir in layout guide; do
  d="$root/crates/wasmchart-core/src/$dir"
  [ -d "$d" ] || { echo "check-no-style-literals: missing directory $d" >&2; exit 2; }
done

while IFS= read -r file; do
  case "$file" in */guide/fixture.rs) continue ;; esac
  # Text before the first #[cfg(test)] line (all of it if there is none).
  body="$(awk '/#\[cfg\(test\)\]/ { exit } { print NR ": " $0 }' "$file")"
  rc=0
  hits="$(printf '%s\n' "$body" | grep -E '#[0-9a-fA-F]{6}|0x[0-9a-fA-F]{2}' )" || rc=$?
  if [ "$rc" -eq 0 ]; then
    printf '%s\n' "$hits" | sed "s|^|${file#"$root"/}:|"
    status=1
  elif [ "$rc" -ne 1 ]; then
    echo "check-no-style-literals: grep failed on $file" >&2
    exit 2
  fi
done < <(find "$root/crates/wasmchart-core/src/layout" "$root/crates/wasmchart-core/src/guide" -name '*.rs' | sort)

if [ "$status" -ne 0 ]; then
  echo "check-no-style-literals: style literals found; move them to theme tokens" >&2
fi
exit "$status"
