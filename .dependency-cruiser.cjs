/**
 * dependency-cruiser config — automated enforcement of the SPEC §2
 * package-boundary rules (previously "enforce by review").
 *
 * Resolved module paths in this pnpm workspace look like:
 *   packages/engine/src/...   packages/connectors/src/...
 *   packages/ui/src/...       packages/data/src/...
 *   apps/web/src/...          apps/server/src/...   apps/mobile/src/...
 * Workspace deps (`@libartus/*`) resolve through node_modules symlinks to the
 * package's `main` barrel (packages/<pkg>/src/index.ts).
 *
 * @type {import('dependency-cruiser').IConfiguration}
 */
module.exports = {
  forbidden: [
    // ── SPEC §2: engine is framework-free ─────────────────────────────
    // `engine` imports nothing from ui/connectors/data and no React.
    {
      name: "engine-is-framework-free",
      comment:
        "SPEC §2: packages/engine must import nothing from ui/connectors/data " +
        "and must stay framework-free (no React). The reader engine runs in a " +
        "sandboxed iframe over a typed EngineHost interface.",
      severity: "error",
      from: { path: "^packages/engine/src" },
      // Match both the resolved workspace path (declared deps) AND the bare
      // specifier (an undeclared forbidden import stays unresolved as its raw
      // module string — exactly the case we most need to catch).
      to: {
        path: [
          "^packages/(ui|connectors|data)/",
          "^@libartus/(ui|connectors|data)(/|$)",
          "(^|[/\\\\])react(-dom)?([/\\\\]|$)",
        ],
      },
    },

    // ── SPEC §2: connectors never depend on ui / React ────────────────
    // `connectors` are pure fetch + parsing over an injectable HttpClient.
    {
      name: "connectors-no-ui-no-react",
      comment:
        "SPEC §2: packages/connectors is pure fetch + parsing over an " +
        "injectable HttpClient — it must import nothing from ui and no React.",
      severity: "error",
      from: { path: "^packages/connectors/src" },
      to: {
        path: [
          "^packages/ui/",
          "^@libartus/ui(/|$)",
          "(^|[/\\\\])react(-dom)?([/\\\\]|$)",
        ],
      },
    },

    // ── SPEC §2: ui/apps reach book servers only through connectors ───
    // ui/apps must never import a Kavita/Komga/OPDS client directly; they go
    // through the `@libartus/connectors` barrel (packages/connectors/src/index).
    // A deep import into connectors internals resolves to a non-index path and
    // is forbidden here.
    {
      name: "ui-apps-through-connectors-barrel",
      comment:
        "SPEC §2: ui/apps never speak raw HTTP to book servers — always via " +
        "@libartus/connectors. Import the package barrel, not the internal " +
        "Kavita/Komga/OPDS client modules directly.",
      severity: "error",
      from: { path: "^(packages/ui|apps/web|apps/mobile)/src" },
      // The barrel import `@libartus/connectors` (bare, no subpath) is allowed;
      // any deep import into connectors internals is not — whether it resolves
      // (packages/connectors/src/<non-index>) or stays a bare subpath specifier
      // (@libartus/connectors/<something>).
      to: {
        path: ["^packages/connectors/src/", "^@libartus/connectors/"],
        pathNot: "^packages/connectors/src/index\\.[jt]s$",
      },
    },

    // ── SPEC §2: apps/server shares only packages/data ────────────────
    {
      name: "server-shares-only-data",
      comment:
        "SPEC §2: apps/server (Hono sync API) shares only packages/data schema " +
        "types. It must not import engine, ui, connectors, or other apps.",
      severity: "error",
      from: { path: "^apps/server/src" },
      to: {
        path: [
          "^packages/(engine|ui|connectors)/",
          "^@libartus/(engine|ui|connectors)(/|$)",
          "^apps/(web|mobile)/",
          "^@libartus/(web|mobile)(/|$)",
        ],
      },
    },

    // ── Generic hygiene shipped by dependency-cruiser ─────────────────
    {
      name: "no-circular",
      comment:
        "No circular dependencies — they couple modules and break clean " +
        "layering / build ordering.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],

  options: {
    // Resolve the graph starting from src only; keep test/dist/generated and
    // build artifacts out of scope (rules are about shipped source).
    // Reach node_modules leaves (so rules can see e.g. React imports) but do
    // not recurse into them.
    doNotFollow: { path: "node_modules" },
    exclude: {
      path: [
        "[.](?:test|spec)[.][jt]sx?$",
        "[.]generated[.][jt]s$",
        "[/\\\\]dist(-ts)?[/\\\\]",
        "[/\\\\]generated[/\\\\]",
        "[/\\\\]migrations[/\\\\]",
        "[/\\\\]test[/\\\\]",
        "[/\\\\]__tests__[/\\\\]",
      ],
    },
    // The repo pins TypeScript 7 for its own build, which dependency-cruiser
    // does not yet support (it would silently skip .tsx sources and fail to
    // resolve workspace/external imports — making these rules vacuous). We give
    // dependency-cruiser its own nested typescript@5.9.3 via a pnpm
    // packageExtensions entry in root package.json, so its tsc parser works.
    //
    // tsPreCompilationDeps stays at the dependency-cruiser default (false): we
    // gate runtime/value imports — how React, HTTP clients, and cross-package
    // code actually couple. Following type-only imports (all `import type` under
    // verbatimModuleSyntax) would also flag benign erased-at-runtime barrel
    // cycles (e.g. connectors' index<->opds re-export) that no bundler emits.
    tsPreCompilationDeps: false,
    tsConfig: { fileName: "tsconfig.base.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json"],
    },
  },
};
