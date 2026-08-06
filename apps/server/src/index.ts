/**
 * @libartus/server — Hono sync server + kosync compat + optional
 * authenticated media/OPDS proxy. Shares only packages/data schema types.
 * Real implementation lands in M5 (SPEC §7.3); health stub until then.
 */
import { Hono } from "hono";

export const app = new Hono();

app.get("/healthz", (c) => c.json({ ok: true }));
