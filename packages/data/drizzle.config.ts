import { defineConfig } from "drizzle-kit";

/**
 * drizzle-kit config. Generated SQL is committed under `./migrations` and
 * applied at boot by `runMigrations` (see `src/migrate.ts`) — drizzle-kit is a
 * build-time tool only; nothing here ships to the client.
 */
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/schema.ts",
  out: "./migrations",
});
