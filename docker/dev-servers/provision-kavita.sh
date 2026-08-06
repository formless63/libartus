#!/usr/bin/env bash
# Provision a fresh Kavita in the dev container for connector integration tests.
#
# A freshly-booted Kavita has no admin and no API key (its Plugin/authenticate
# endpoint 401s), so the live adapter harness can't run against it out of the
# box. This script does the entire first-run programmatically against the
# running container's HTTP API — no web UI needed:
#
#   1. POST /api/Account/register        → creates the first admin (idempotent:
#                                           Kavita no-ops once an admin exists;
#                                           we then fall back to /login).
#   2. POST /api/Plugin/authenticate     → sanity-checks apiKey → JWT.
#   3. POST /api/Library/create (x2)     → Books (/library/books) + Comics
#                                           (/library/comics).
#   4. POST /api/Library/scan            → index the seeded fixtures.
#
# It prints `KAVITA_API_KEY=<key>` on the last line for the harness to consume:
#
#   export $(bash docker/dev-servers/provision-kavita.sh | tail -1)
#   KAVITA_LIVE=1 pnpm test
#
# NOTE: the seeded fixtures must live in per-series SUBFOLDERS
# (library/books/<Series>/<file>.epub) — recent Kavita ignores loose files in a
# library root. See README "Seed the library".
set -euo pipefail

BASE="${KAVITA_URL:-http://localhost:5000}"
USERNAME="${KAVITA_USERNAME:-endpaper}"
PASSWORD="${KAVITA_PASSWORD:-Endpaper!23}"
EMAIL="${KAVITA_EMAIL:-dev@endpaper.local}"

jqget() { # extract a top-level string field from a JSON blob via python3
  python3 -c "import sys,json;print(json.load(sys.stdin).get('$1') or '')"
}

echo "[provision] registering first admin ($USERNAME) at $BASE" >&2
reg=$(curl -s -X POST "$BASE/api/Account/register" \
  -H 'Content-Type: application/json' \
  -d "{\"username\":\"$USERNAME\",\"password\":\"$PASSWORD\",\"email\":\"$EMAIL\"}")
apikey=$(printf '%s' "$reg" | jqget apiKey 2>/dev/null || true)

if [ -z "$apikey" ]; then
  echo "[provision] admin already exists — logging in to read apiKey" >&2
  login=$(curl -s -X POST "$BASE/api/Account/login" \
    -H 'Content-Type: application/json' \
    -d "{\"username\":\"$USERNAME\",\"password\":\"$PASSWORD\"}")
  apikey=$(printf '%s' "$login" | jqget apiKey)
fi
[ -n "$apikey" ] || { echo "[provision] FATAL: could not obtain apiKey" >&2; exit 1; }

echo "[provision] verifying Plugin/authenticate (apiKey -> JWT)" >&2
jwt=$(curl -s -X POST "$BASE/api/Plugin/authenticate?apiKey=$apikey&pluginName=Endpaper" | jqget token)
[ -n "$jwt" ] || { echo "[provision] FATAL: Plugin/authenticate returned no token" >&2; exit 1; }

# Idempotent library create — skip a name that already exists.
existing=$(curl -s -H "Authorization: Bearer $jwt" "$BASE/api/Library/libraries")
mklib() { # name folder type fileGroupTypes
  if printf '%s' "$existing" | python3 -c "import sys,json;n='$1';sys.exit(0 if any(l.get('name')==n for l in json.load(sys.stdin)) else 1)" 2>/dev/null; then
    echo "[provision] library '$1' already exists — skipping" >&2
    return 0
  fi
  echo "[provision] creating library '$1' -> $2" >&2
  curl -s -o /dev/null -X POST "$BASE/api/Library/create" \
    -H "Authorization: Bearer $jwt" -H 'Content-Type: application/json' \
    -d "{\"id\":0,\"name\":\"$1\",\"type\":$3,\"folders\":[\"$2\"],\"folderWatching\":false,\"includeInDashboard\":true,\"includeInSearch\":true,\"manageCollections\":false,\"manageReadingLists\":false,\"allowScrobbling\":false,\"allowMetadataMatching\":false,\"enableMetadata\":true,\"removePrefixForSortName\":false,\"inheritWebLinksFromFirstChapter\":false,\"fileGroupTypes\":$4,\"excludePatterns\":[]}"
}
# LibraryType: 1=Comic, 2=Book.  FileTypeGroup: 1=Archive, 2=Epub, 3=Pdf.
mklib "Books"  "/library/books"  2 "[2,3]"
mklib "Comics" "/library/comics" 1 "[1]"

echo "[provision] scanning libraries" >&2
for id in $(curl -s -H "Authorization: Bearer $jwt" "$BASE/api/Library/libraries" \
    | python3 -c "import sys,json;print(' '.join(str(l['id']) for l in json.load(sys.stdin)))"); do
  curl -s -o /dev/null -X POST "$BASE/api/Library/scan?libraryId=$id&force=true" -H "Authorization: Bearer $jwt"
done

echo "[provision] waiting for series to index" >&2
for _ in $(seq 1 30); do
  n=$(curl -s -X POST "$BASE/api/Series/v2?PageNumber=1&PageSize=100" \
      -H "Authorization: Bearer $jwt" -H 'Content-Type: application/json' -d '{}' \
      | python3 -c "import sys,json;print(len(json.load(sys.stdin)))" 2>/dev/null || echo 0)
  [ "$n" -ge 1 ] && { echo "[provision] indexed $n series" >&2; break; }
  sleep 2
done

# Last line = machine-consumable. Do not echo the key to stderr above.
echo "KAVITA_API_KEY=$apikey"
