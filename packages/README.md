# Packages are deep modules

Each workspace package hides a lot of behaviour behind a small interface. Its **entry points** are the files at the root of `src/` that its `package.json` `exports` names. Everything in a subfolder of `src/` is implementation and is private.

```
packages/<name>/
  package.json      ← "exports": { ".": "./src/index.ts" }
  src/
    index.ts        ← an entry point (public). Import it as `@pnl/<name>`.
    client.ts       ← another entry point, if the package needs one (add it to `exports`)
    lib/            ← implementation: hidden from outside, free to import each other
    tests/          ← tests and fixtures (a subfolder, so private)
```

`@pnl/db` is the reference shape: `src/index.ts` is the whole interface and everything else lives in `src/lib/`.

**Avoid barrel files.** Do not re-export a whole subtree through one index. Export only what callers need, and when a package serves different callers, give it several small entry points.

## Rules

`pnpm check:boundaries` enforces these with dependency-cruiser (`.dependency-cruiser.cjs`). They also run in `just check` and in CI via `check:ci`.

1. **Entry-point boundary.** Code outside a package (an app or another package) may import only that package's entry points. Use the package name (`@pnl/db`). Never use a relative path into `packages/<name>/src/<subfolder>/` or a specifier like `@pnl/db/src/…`.
2. **Intra-package freedom.** A package's own files import each other freely.
3. **Tests through the entry points.** Files in `src/tests/` may import any package's entry points and their own fixtures, but no package's internals, not even their own. Nothing outside `tests/` may import from it.
4. **No cycles.** No dependency cycles anywhere in `packages/` or `apps/`.

The config also enforces layering from [ADR-0004](../docs/adr/0004-package-layering.md): `money`, `types` ← `engine` ← `db` ← apps.

`@pnl/statement` is a newer pure package that follows the same rules. It reads a Statement's rows into Transactions, and sits beside `engine` below `db`: it may import only `money` and `types`, and only `@pnl/db` and the apps may import it. `engine` and `statement` never import each other.

Only apps may import `@pnl/db`. Only `@pnl/db` (plus `@pnl/types`, for the schema) may import `drizzle-orm`. Packages never import apps.

If a rule fails, do not loosen the config. Either import through an entry point, or decide that the behaviour belongs in the interface and export it from `src/index.ts`.
