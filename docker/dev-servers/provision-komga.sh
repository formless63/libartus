#!/usr/bin/env bash
# Provision a fresh Komga in the dev container for connector integration tests.
#
# A freshly-booted Komga is unclaimed (no admin) and has no library, so the live
# adapter harness (packages/connectors/test/komga/adapter.live.test.ts) can't run
# against it out of the box. This script does the entire first-run against the
# running container's HTTP API — no web UI needed:
#
#   1. POST /api/v1/claim                    → creates the first admin
#                                              (idempotent: skipped if claimed).
#   2. POST /api/v1/libraries                → add the Comics library at
#                                              /data/comics (idempotent by name).
#   3. wait for series to index.
#   4. POST /api/v2/users/me/api-keys        → mint an X-API-Key for the harness.
#
# It prints `KOMGA_API_KEY=<key>` on the last line for the harness to consume:
#
#   export $(bash docker/dev-servers/provision-komga.sh | tail -1)
#   KOMGA_LIVE=1 pnpm test
#
# The harness also accepts HTTP Basic (KOMGA_EMAIL/KOMGA_PASSWORD) if you skip
# the API key. Credentials are injected via env and never persisted (SPEC §10.2).
set -euo pipefail

BASE="${KOMGA_URL:-http://localhost:25600}"
EMAIL="${KOMGA_EMAIL:-dev@libartus.local}"
PASSWORD="${KOMGA_PASSWORD:-Libartus!23}"

pyget() { # extract a top-level field from a JSON blob on stdin
  python3 -c "import sys,json;print(json.load(sys.stdin).get('$1') or '')"
}

echo "[provision] checking claim status at $BASE" >&2
claimed=$(curl -s -m 8 "$BASE/api/v1/claim" | pyget isClaimed)
if [ "$claimed" != "True" ] && [ "$claimed" != "true" ]; then
  echo "[provision] claiming first admin ($EMAIL)" >&2
  curl -s -o /dev/null -X POST "$BASE/api/v1/claim" \
    -H "X-Komga-Email: $EMAIL" -H "X-Komga-Password: $PASSWORD"
else
  echo "[provision] already claimed — using existing admin" >&2
fi

AUTH=(-u "$EMAIL:$PASSWORD")

# Idempotent library create — skip if a library with this name already exists.
existing=$(curl -s -m 8 "${AUTH[@]}" "$BASE/api/v1/libraries")
if printf '%s' "$existing" | python3 -c "import sys,json;sys.exit(0 if any(l.get('name')=='Comics' for l in json.load(sys.stdin)) else 1)" 2>/dev/null; then
  echo "[provision] library 'Comics' already exists — skipping" >&2
else
  echo "[provision] creating library 'Comics' -> /data/comics" >&2
  curl -s -o /dev/null -m 15 "${AUTH[@]}" -X POST "$BASE/api/v1/libraries" \
    -H 'Content-Type: application/json' \
    -d '{"name":"Comics","root":"/data/comics","importComicInfoBook":true}'
fi

echo "[provision] waiting for series to index" >&2
for _ in $(seq 1 30); do
  n=$(curl -s -m 8 "${AUTH[@]}" "$BASE/api/v1/series?size=50" \
      | python3 -c "import sys,json;print(json.load(sys.stdin).get('totalElements',0))" 2>/dev/null || echo 0)
  [ "$n" -ge 1 ] && { echo "[provision] indexed $n series" >&2; break; }
  sleep 2
done

echo "[provision] minting an API key for the harness" >&2
apikey=$(curl -s -m 8 "${AUTH[@]}" -X POST "$BASE/api/v2/users/me/api-keys" \
  -H 'Content-Type: application/json' -d '{"comment":"libartus-live-harness"}' \
  | pyget key)
[ -n "$apikey" ] || { echo "[provision] FATAL: could not mint an API key" >&2; exit 1; }

# Last line = machine-consumable. Do not echo the key to stderr above.
echo "KOMGA_API_KEY=$apikey"
