#!/usr/bin/env bash
# Requires the gating CI jobs on main (WART-10). Re-run when required job names change (X19).
# Needs a gh login with admin rights on the repo.
set -euo pipefail
REPO="TylerCorkill/wasm-chart"
CHECKS=("rust" "build" "browser (chromium-webgl2)" "browser (chromium-webgpu)" "cli-turbopack" "budgets" "esbuild-angular" "smoke-gate" "browser (firefox)" "browser (webkit)" "wasm-bindgen-test (chrome)" "wasm-bindgen-test (firefox)")
# browser (chromium-webgpu) is gating: the runner found a WebGPU adapter in 3 consecutive runs.

contexts=$(printf '%s\n' "${CHECKS[@]}" | jq -R . | jq -s -c .)
body=$(jq -n --argjson contexts "$contexts" '{
  required_status_checks: { strict: true, contexts: $contexts },
  enforce_admins: false,
  required_pull_request_reviews: null,
  restrictions: null,
  allow_force_pushes: false,
  allow_deletions: false
}')

gh api -X PATCH "repos/$REPO" -F allow_squash_merge=true >/dev/null
echo "$body" | gh api -X PUT "repos/$REPO/branches/main/protection" --input -
