# Local dev servers: Kavita + Komga

Local Kavita and Komga instances for connector integration tests (SPEC §13 M0
acceptance: "dev-servers compose boots"). Not for production use — auth is
whatever each app's first-run wizard sets, and no reverse proxy/TLS is
configured.

## Ports

| Service | Port  | URL                     |
|---------|-------|-------------------------|
| Kavita  | 5000  | http://localhost:5000  |
| Komga   | 25600 | http://localhost:25600 |

## Seed the library

`./library` and `./data` are gitignored (see repo root `.gitignore`) and are
not created by `git clone` — seed them before first boot. `fixtures/` at the
repo root is **read-only**; always copy, never move or edit files in place.

```bash
cd docker/dev-servers
mkdir -p "library/books/Endpaper Minimal Fixture" "library/comics/Synthetic Panels" data/kavita data/komga
cp ../../fixtures/minimal.epub "library/books/Endpaper Minimal Fixture/"
cp ../../fixtures/synthetic-panels.cbz "library/comics/Synthetic Panels/"
# real-world PD epubs, if fetched — one subfolder each so Kavita indexes them:
for f in ../../fixtures/external/*.epub; do [ -e "$f" ] && mkdir -p "library/books/$(basename "$f" .epub)" && cp "$f" "library/books/$(basename "$f" .epub)/"; done 2>/dev/null || true
```

- `library/books/` — EPUBs, scanned by Kavita.
- `library/comics/` — CBZ/CBR, scanned by Kavita and Komga.
- Both containers mount the whole `./library` tree (Kavita at `/library`,
  Komga at `/data`), so both apps see both subfolders; each app's own
  library config decides what it actually indexes (see first-run notes).
- Re-run `fetch-fixtures.sh` at any time — real-world PD fixtures land in
  `fixtures/external/` (gitignored) and the copy step above will pick them
  up on the next seed.
- **Each book/comic must live in its own subfolder** (`books/<Series>/<file>`).
  Current Kavita (`jvmilazz0/kavita:latest`, verified M2-13) treats a
  subfolder as a series and **ignores loose files in a library root** — a
  flat `books/minimal.epub` scans to *0 series*. The per-series subfolder is
  the series name. (Komga is more permissive, but the same layout works for
  both.)

## Start / stop

```bash
# from repo root
docker compose -f docker/dev-servers/compose.yml up -d

# tear down containers, keep ./library and ./data (volumes) for next time
docker compose -f docker/dev-servers/compose.yml down

# tear down AND wipe seeded config/library (only if you want a clean slate)
docker compose -f docker/dev-servers/compose.yml down
rm -rf docker/dev-servers/library docker/dev-servers/data
```

Check status / health:

```bash
docker compose -f docker/dev-servers/compose.yml ps
```

Kavita exposes a container healthcheck (`Up ... (healthy)` in `ps` output
once it's ready, ~20-30s after start). Komga has no built-in Docker
healthcheck in this compose file; poll `http://localhost:25600/actuator/health`
(returns `{"status":"UP"}`) instead.

## First-run notes

- **Kavita** (`http://localhost:5000`): first load serves the app shell
  (200 OK) and prompts you to create the initial admin account. This can be
  done **entirely over the API** (no UI) — see "Provision Kavita for the live
  integration test" below. `POST /api/Account/register` creates the first
  admin and returns a `UserDto` carrying both the JWT and the per-install
  `apiKey`; a fresh install has no admin, so `POST /api/Plugin/authenticate`
  401s until this runs. After that, create libraries and scan via the API (or
  Settings → Libraries in the UI) so it indexes the seeded fixtures.
- **Komga** (`http://localhost:25600`): first load serves the app shell
  (200 OK); create the admin account through the UI on first visit. Add
  `/data` (or `/data/comics` for just CBZ/CBR) as a library from
  Settings → Libraries.
- Neither app needs any auth/API-token setup for M0 — "reachable and
  serving HTTP" is the acceptance bar. No credentials are pre-provisioned
  in this compose file.
- `docker-compose.yml`'s `environment: JAVA_TOOL_OPTIONS=-Xmx512m` on Komga
  caps its heap for a lightweight dev box; raise it if scanning a much
  larger library.

## Provision Kavita for the live integration test

A fresh Kavita has no admin and no API key, so the live connector harness
(`packages/connectors/test/kavita/adapter.live.test.ts`) can't run against it
out of the box. `provision-kavita.sh` does the whole first-run over the API —
register the admin, verify `apiKey → JWT`, create the Books + Comics
libraries, scan, and print `KAVITA_API_KEY=<key>` on its last line. It is
idempotent (re-run safe: skips existing admin/libraries).

```bash
# from repo root — containers must be up + healthy, and the library seeded
docker compose -f docker/dev-servers/compose.yml up -d

# provision (register admin, create + scan libraries); grab the printed key
export $(bash docker/dev-servers/provision-kavita.sh | tail -1)   # KAVITA_API_KEY=…

# run the live harness (skipped unless KAVITA_LIVE=1 AND server reachable)
KAVITA_LIVE=1 pnpm test          # or: KAVITA_LIVE=1 KAVITA_API_KEY=<key> pnpm test
```

The harness is **skipped by default** (`describe.skipIf(!KAVITA_LIVE)`), so
`pnpm check` / CI stay green without Docker. Env knobs (all optional):
`KAVITA_URL` (default `http://localhost:5000`), `KAVITA_API_KEY`,
`KAVITA_USERNAME` / `KAVITA_PASSWORD` (default `endpaper` / `Endpaper!23`,
used to log in and read the apiKey if `KAVITA_API_KEY` is unset). Credentials
are injected via env and never persisted (SPEC §10.2).

## Verified

Booted with `docker compose up -d` against `jvmilazz0/kavita:latest` and
`gotson/komga:latest` (pulled fresh, no cache), seeded with
`fixtures/minimal.epub` and `fixtures/synthetic-panels.cbz`:

- Kavita: container health "healthy"; `GET /` → 200; `GET /api/health` → 200.
- Komga: `GET /` → 200; `GET /actuator/health` → `{"status":"UP"}`
  (`GET /api/v1/health` → 401, expected — that endpoint requires auth).

**M2-13 — live Kavita adapter (D1 harness, against the running container):**
provisioned via `provision-kavita.sh` (admin `endpaper`, Books + Comics
libraries scanned → book series "Endpaper Minimal Fixture" (2 pages) + comic
series "synthetic-panels"). All 5 live assertions passed:

- authenticate `apiKey → JWT → Bearer` (`POST /api/Plugin/authenticate` → 200).
- browse: `GET /api/Library/libraries` (2), `POST /api/Series/v2` (2 series),
  volumes/chapters walked to real IDs.
- cover: `GET /api/Image/series-cover` for the comic → 200, 18 363 bytes, PNG
  magic (`89 50`). (The bare EPUB has no embedded cover → 404; the harness
  picks a coverable series.)
- download: `GET /api/Download/chapter` → 200, 2 721 bytes, `PK` (ZIP) magic.
- **two-way page-accurate progress round-trip (M2 acceptance):**
  `POST /api/Reader/progress {pageNum:1}` → `GET /api/Reader/get-progress`
  returned `pageNum:1`; updated to `pageNum:2` → read back `pageNum:2`. Both
  asserted against the live server, not fixtures.

Stack was then `docker compose down`, leaving `./library` and `./data` in
place for future integration tests.
