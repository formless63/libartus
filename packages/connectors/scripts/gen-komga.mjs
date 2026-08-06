/**
 * Generate Komga API types from the live OpenAPI document — SPEC §6.6.
 *
 * Mirrors `gen:kavita`, but with one documented pre-processing step. Komga's
 * v2 search API (`POST /series/list`, `/books/list`) models its query operators
 * as a discriminated `allOf` family (`SearchOperator*`) where the leaf types do
 * `Omit<SearchOperatorBoolean, "operator">` back onto their parent union. That
 * is a genuine circular type alias; openapi-typescript emits it faithfully, and
 * this repo's TypeScript 7 compiler rejects the cycle with TS2502.
 *
 * The Komga adapter never touches those search endpoints (it browses via
 * `GET /series`, `GET /series/{id}/books`), so before generation we replace
 * every `SearchOperator*` schema with a permissive object. All `$ref`s to them
 * (e.g. from `SearchConditionDto`) still resolve — only the recursive shape is
 * dropped. Everything the adapter uses (libraries/series/books/pages/progress)
 * is generated verbatim from the live document. This keeps `pnpm gen:komga`
 * fully reproducible from the served OpenAPI URL — no hand-editing of the
 * committed output.
 *
 * Env: KOMGA_OPENAPI_URL overrides the source (default the dev container).
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import openapiTS, { astToString } from "openapi-typescript";

const SOURCE =
  process.env.KOMGA_OPENAPI_URL ?? "http://localhost:25600/v3/api-docs";
const OUT = fileURLToPath(
  new URL("../src/komga/generated/komga-api.ts", import.meta.url),
);

const res = await fetch(SOURCE);
if (!res.ok) {
  throw new Error(
    `Failed to fetch Komga OpenAPI from ${SOURCE}: ${res.status}`,
  );
}
const doc = await res.json();

// Neutralize the recursive SearchOperator* family (see file header). Keep the
// names so referring schemas resolve; drop the circular shape.
const schemas = doc.components?.schemas ?? {};
let neutralized = 0;
for (const name of Object.keys(schemas)) {
  if (name.startsWith("SearchOperator")) {
    schemas[name] = { type: "object", additionalProperties: true };
    neutralized++;
  }
}
console.error(
  `[gen:komga] source=${SOURCE} — neutralized ${neutralized} recursive SearchOperator* schema(s)`,
);

const ast = await openapiTS(doc);
writeFileSync(OUT, astToString(ast));
console.error(`🚀 ${SOURCE} → ${OUT}`);
