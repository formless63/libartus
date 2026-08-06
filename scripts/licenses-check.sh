#!/usr/bin/env bash
# License gate across all workspace packages. The npm-arborist walker inside
# license-checker-rseidelsohn cannot traverse a pnpm workspace from the root
# (root has no production deps), so we run it inside each package that has
# production dependencies. Allowlist string is normative (SPEC §4 / §11.4).
set -euo pipefail
cd "$(dirname "$0")/.."

ALLOW='MIT;ISC;BSD-2-Clause;BSD-3-Clause;Apache-2.0;MPL-2.0;0BSD;CC0-1.0;Unlicense;Python-2.0;BlueOak-1.0.0'

status=0
for dir in packages/* apps/*; do
  [ -f "$dir/package.json" ] || continue
  node -e "const p=require('./$dir/package.json'); process.exit(Object.keys(p.dependencies||{}).length ? 0 : 1)" || continue
  echo "licenses:check → $dir"
  (cd "$dir" && pnpm exec license-checker-rseidelsohn --production --excludePrivatePackages --onlyAllow "$ALLOW") || status=1
done
exit $status
