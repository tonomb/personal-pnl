## Project

Personal P&L — a personal finance management app modeled after company P&L statements (and eventually Free Cash Flow). MVP scope: CSV bank statement ingestion, manual transaction categorization, and a monthly P&L view with key financial health indicators.

## Type Safety Architecture

Types flow in one direction with no manual sync required:

```
packages/types/schema.ts (Drizzle schema)
  → Drizzle infers TypeScript types for all tables
  → Zod schemas validate all inputs
  → tRPC AppRouter exported from Worker
  → Frontend imports AppRouter type only (no runtime Worker code in browser bundle)
```

The `AppRouter` type is the single contract between frontend and backend.


## Monorepo Structure

Cloudflare Workers monorepo using **pnpm workspaces** + **Turborepo** + **Hono** framework.

- `apps/` — Deployable Cloudflare Worker applications, each with its own `wrangler.jsonc`
- `packages/` — Shared code:
  - `@repo/hono-helpers` — Hono middleware and utilities (error handling, logging, request data)
  - `@repo/tools` — Dev scripts; worker `package.json` scripts delegate here for consistency
  - `@repo/typescript-config` — Shared TS config (linting is Oxlint via root `.oxlintrc.json`, formatting is oxfmt via `.oxfmtrc.json`)
  - `@repo/workspace-dependencies` — Pinned dependency versions via syncpack
- `turbo/` — `turbo gen` templates (`fetch-worker`, `fetch-worker-vite`)

Packages are deep modules. Read [packages/README.md](./packages/README.md) before adding or importing one. `pnpm check:boundaries` enforces it.


**Always use the shadcn CLI to add new components:**

```bash
cd apps/web && pnpm dlx shadcn@latest add <component-name>
```

Do NOT hand-write components from scratch. The CLI handles `@base-ui/react` wiring and Tailwind theming automatically. Existing components live in `apps/web/src/components/ui/`.

## Agent skills

- **Issues** live in Linear (team `LAG`, project "Personal PNL"); GitHub holds code and PRs only. Read `docs/agents/issue-tracker.md` before reading, filing or triaging an issue (labels: `docs/agents/triage-labels.md`).
- **Domain** terms come from `GLOSSARY.md`; decisions from `docs/adr/`. Read the relevant ones before naming a domain concept or touching money, FX or P&L logic.
