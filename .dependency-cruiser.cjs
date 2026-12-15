// @ts-check
// Deep-module enforcement for dependency-cruiser. See packages/README.md.
//
// Each workspace package under packages/ is a DEEP MODULE: a lot of behaviour
// behind a small interface. A package's PUBLIC SURFACE is its ENTRY POINTS —
// the files at the root of its src/ folder (and only the ones its package.json
// `exports` names are reachable by bare specifier). Everything in a SUBFOLDER of
// src/ is private — by convention `src/lib/` for implementation and `src/tests/`
// for tests, though any subfolder is private.
//
// Run with: pnpm check:boundaries

/** Where packages live. One immediate child dir per package (flat, no nesting). */
const PACKAGES_ROOT = "packages";

// --- derived patterns (no need to edit) -------------------------------------
const R = PACKAGES_ROOT;
/** A package's private internals: anything inside a subfolder of its src/. */
const PACKAGE_INTERNALS = `^${R}/[^/]+/src/[^/]+/`;
/** A package's tests folder. */
const PACKAGE_TESTS = `^${R}/[^/]+/src/tests/`;

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "entrypoint-boundary-from-app",
      comment:
        "App/root code may import a package's entry points (its src/ root files), but nothing inside its subfolders.",
      severity: "error",
      from: { pathNot: `^${R}/` }, // importer is NOT inside any package
      to: { path: PACKAGE_INTERNALS }
    },
    {
      name: "entrypoint-boundary-across-packages",
      comment:
        "A package's own files import each other freely, but may reach OTHER packages only through their entry points — never their internals.",
      severity: "error",
      // importer is inside a package ($1), but is not a test file
      from: { path: `^${R}/([^/]+)/`, pathNot: PACKAGE_TESTS },
      to: {
        path: PACKAGE_INTERNALS,
        pathNot: `^${R}/$1/` // same package → intra-package freedom
      }
    },
    {
      name: "tests-through-entrypoints",
      comment:
        "A package's tests exercise it through its entry points like everyone else: they may import any package's entry points and their own tests/ fixtures, but never any package's internals — not even their own.",
      severity: "error",
      from: { path: `^${R}/([^/]+)/src/tests/` }, // a test file, in package $1
      to: {
        path: PACKAGE_INTERNALS,
        pathNot: `^${R}/$1/src/tests/` // own tests/ fixtures → allowed
      }
    },
    {
      name: "tests-folder-is-private",
      comment: "A package's tests/ folder is reachable only from tests — nothing else may import fixtures.",
      severity: "error",
      from: { pathNot: PACKAGE_TESTS }, // importer is not itself a test
      to: { path: PACKAGE_TESTS }
    },
    {
      name: "no-deep-package-specifiers",
      comment:
        "Import a workspace package by its exported name (`@pnl/db`), never by a path into its source (`@pnl/db/src/lib/…`). package.json `exports` already blocks these at build time; this catches them before you reach for an exports entry.",
      severity: "error",
      from: {},
      to: { path: "^@(pnl|repo)/[^/]+/src/" }
    },
    {
      name: "no-cross-app-imports",
      comment:
        "Apps are deployed separately and share runtime code only through packages. Also guards tsconfig.depcruise.json: `@/*` maps to apps/web, so another app using `@/` fails here.",
      severity: "error",
      from: { path: "^apps/([^/]+)/" },
      // Type-only imports through an app's package.json `exports` are the one
      // allowed seam: the web imports `AppRouter` from `pnl-api/router` (ADR-0004).
      to: { path: "^apps/", pathNot: "^apps/$1/", dependencyTypesNot: ["type-only"] }
    },
    {
      name: "no-circular",
      comment: "No dependency cycles.",
      severity: "error",
      from: {},
      to: { circular: true }
    },

    // --- Layering (ADR-0004: money, types ← engine ← db ← apps; statement sits
    // beside engine, below db, under the same rules: see packages/README.md) --
    // Each rule also matches the bare specifier: pnpm only links declared
    // dependencies, so an undeclared `@pnl/db` import stays unresolved and is
    // caught by name instead of by path.
    {
      name: "packages-do-not-import-apps",
      comment: "Dependencies flow from apps into packages, never back.",
      severity: "error",
      from: { path: `^${R}/` },
      to: { path: "^apps/" }
    },
    {
      name: "only-apps-import-db",
      comment: "@pnl/db sits at the top of the package stack (ADR-0004); no other package may depend on it.",
      severity: "error",
      from: { path: `^${R}/`, pathNot: `^${R}/db/` },
      to: { path: [`^${R}/db/`, "^@pnl/db($|/)"] }
    },
    {
      name: "engine-below-db",
      comment: "@pnl/types and @pnl/money are the contract and utilities layer; they may not depend on @pnl/engine.",
      severity: "error",
      from: { path: `^${R}/(types|money)/` },
      to: { path: [`^${R}/engine/`, "^@pnl/engine($|/)"] }
    },
    {
      name: "money-is-a-leaf",
      comment: "@pnl/money is a leaf utility; it may not depend on the domain packages.",
      severity: "error",
      from: { path: `^${R}/money/` },
      to: { path: [`^${R}/(types|engine|statement|db)/`, "^@pnl/(types|engine|statement|db)($|/)"] }
    },
    {
      name: "statement-below-db",
      comment:
        "@pnl/statement reads Statements for @pnl/db and the apps (money, types ← statement ← db ← apps); no other package may depend on it.",
      severity: "error",
      from: { path: `^${R}/`, pathNot: `^${R}/(statement|db)/` },
      to: { path: [`^${R}/statement/`, "^@pnl/statement($|/)"] }
    },
    {
      name: "statement-builds-on-money-and-types",
      comment: "@pnl/statement is pure and may depend only on @pnl/money and @pnl/types among workspace packages.",
      severity: "error",
      from: { path: `^${R}/statement/` },
      to: { path: [`^${R}/(?!statement/|money/|types/)[^/]+/`, "^@pnl/(?!money$|types$|statement$)"] }
    },
    {
      name: "sql-lives-in-db",
      comment:
        "@pnl/db is the only package that queries the database; @pnl/types may use Drizzle only to declare the schema. Apps are covered by the no-restricted-imports override in .oxlintrc.json.",
      severity: "error",
      from: { path: `^${R}/`, pathNot: `^${R}/(db|types)/` },
      to: { path: ["node_modules/drizzle-orm/", "^drizzle-orm($|/)"] }
    }
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: {
      path: ["/dist/", "/\\.wrangler/", "worker-configuration\\.d\\.ts$", "routeTree\\.gen\\.ts$"]
    },
    tsConfig: { fileName: "tsconfig.depcruise.json" },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      // Resolve workspace packages through their package.json `exports` (off by
      // default in dependency-cruiser) so `@pnl/db` lands on packages/db/src/index.ts.
      exportsFields: ["exports"],
      extensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
      conditionNames: ["import", "types", "require", "node", "default"]
    }
  }
};
