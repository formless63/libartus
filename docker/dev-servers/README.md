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
mkdir -p library/books library/comics data/kavita data/komga
cp ../../fixtures/minimal.epub ../../fixtures/external/*.epub library/books/ 2>/dev/null || true
cp ../../fixtures/synthetic-panels.cbz library/comics/
```

- `library/books/` — EPUBs, scanned by Kavita.
- `library/comics/` — CBZ/CBR, scanned by Kavita and Komga.
- Both containers mount the whole `./library` tree (Kavita at `/library`,
  Komga at `/data`), so both apps see both subfolders; each app's own
  library config decides what it actually indexes (see first-run notes).
- Re-run `fetch-fixtures.sh` at any time — real-world PD fixtures land in
  `fixtures/external/` (gitignored) and the copy step above will pick them
  up on the next seed.
- Kavita/Komga do not require per-series subfolders to scan a flat
  directory of files; the `books/` and `comics/` split here is just to keep
  the two fixture kinds organized, not a scanner requirement.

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
  (200 OK) and prompts you to create the initial admin account through the
  UI. After that, add `/library/books` and/or `/library/comics` as a
  library from Settings → Libraries so it scans the seeded fixtures.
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

## Verified

Booted with `docker compose up -d` against `jvmilazz0/kavita:latest` and
`gotson/komga:latest` (pulled fresh, no cache), seeded with
`fixtures/minimal.epub` and `fixtures/synthetic-panels.cbz`:

- Kavita: container health "healthy"; `GET /` → 200; `GET /api/health` → 200.
- Komga: `GET /` → 200; `GET /actuator/health` → `{"status":"UP"}`
  (`GET /api/v1/health` → 401, expected — that endpoint requires auth).

Stack was then `docker compose down`, leaving `./library` and `./data` in
place for future integration tests.
