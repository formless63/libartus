# Libartus sync server (SPEC §7.3, §10.4, §11.2).
# Multi-stage: install the pnpm workspace for @libartus/server, then run as a
# non-root user in a slim runtime. Build CONTEXT is the repo root:
#   docker build -f apps/server/Dockerfile -t libartus-server .
#
# Hardening: runs as a non-root user; the SQLite file is chmod 0600 at open
# (see db.ts) inside an owner-only /data volume; no static file serving (no
# directory listing); no telemetry.

# ── build: resolve the workspace and its native deps ─────────────────────────
FROM node:24-bookworm-slim AS build
RUN corepack enable
# Toolchain in case better-sqlite3 lacks a prebuilt binary for the target arch.
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Workspace manifests first (better layer caching for the install step).
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json tsconfig.json ./
COPY packages/data/package.json         packages/data/
COPY packages/engine/package.json       packages/engine/
COPY packages/ui/package.json           packages/ui/
COPY packages/connectors/package.json   packages/connectors/
COPY apps/web/package.json              apps/web/
COPY apps/server/package.json           apps/server/
COPY apps/mobile/package.json           apps/mobile/

# Install only the server and the workspace deps it needs (@libartus/data).
RUN pnpm install --frozen-lockfile --filter @libartus/server...

# Source for the packages actually executed at runtime (run from TS via tsx).
COPY packages/data packages/data
COPY apps/server   apps/server

# ── runtime: non-root, owner-only data volume ────────────────────────────────
FROM node:24-bookworm-slim AS runtime
RUN corepack enable
WORKDIR /app
RUN useradd --system --uid 10001 --create-home app \
 && mkdir -p /data && chown app:app /data && chmod 700 /data

COPY --from=build --chown=app:app /app /app

USER app
ENV NODE_ENV=production \
    LIBARTUS_DB=/data/libartus.db \
    PORT=8080 \
    HOST=0.0.0.0
EXPOSE 8080
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["pnpm", "--filter", "@libartus/server", "start"]
