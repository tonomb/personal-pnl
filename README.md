# Personal P&L

**A Opinionated Open Source Operating System For Your Personal Finances**

## Backstory

For the past 5 years I have managed my personal finances in the same way I would manage the personal finances of a company. I have a very complicated Excel Sheet to track a Profit & Loss statement to run my personal finances like a company.

P&L are the gold standard for managing and tracking a companys finances why not take the same ideas and bring them over to personal finance.

We're now creating the product as a fully open-source project. The goal is to let you run the app yourself, for free, and use it to manage your own finances and eventually offer a hosted version of the app for a small monthly fee.

## Hosting

This project is designed to run **locally only**. There is no authentication — it is a single-user personal tool and adding auth is out of scope. Do not expose it to the public internet.

## Contributing

Email Me

# Workers Monorepo Template

This template provides a fully featured monorepo for managing multiple Cloudflare Workers.

## Why a Monorepo?

Managing multiple related services (like Cloudflare Workers) in separate repositories can become complex. A monorepo approach offers several advantages:

- **Simplified dependency management** - `pnpm workspaces` allow you to manage dependencies across all your workers and shared packages from a single place. The tool `syncpack` (configured via `.syncpackrc.cjs`) help keep versions consistent.
- **Code sharing and reuse** - Easily create and share common logic, types, and utilities between workers by placing them in the `packages/` directory. Changes to shared code are immediately available to all consumers.
- **Atomic commits** - Changes affecting multiple workers or shared libraries can be committed together, making the history easier to understand and reducing the risk of inconsistencies.
- **Consistent tooling** - Apply the same build, test, linting, and formatting configurations (e.g., via Turborepo in `turbo.json` and shared configs in `packages/`) across all projects, ensuring consistent tooling and code quality across Workers.
- **Streamlined CI** - A single pipeline (like the one in `.github/workflows/`) can build and test all Workers.
- **Easier refactoring** - Refactoring code that spans multiple workers or shared packages is significantly easier within a single repository.

## Prerequisites

- node.js v22 or later
- [pnpm](https://pnpm.io) — the official version is `packageManager` in the root `package.json`
- bun 1.2 or later
- [just](https://just.systems) — task runner

## Getting Started

**Install Dependencies:**

```bash
just install
# or: pnpm install
```

**Run Development Servers:**

Starts the React web app (port 5173) and the API worker (port 8787) concurrently:

```bash
just dev
# or: pnpm dev
```

**Apply Database Schema:**

```bash
pnpm -F pnl-api wrangler d1 create personal-pnl  # create D1 database (first time)
pnpm db:generate                                   # generate a migration after editing the schema
pnpm db:push:local                                 # apply migrations to a local D1
```

Migrations in `packages/types/drizzle/` are applied to the remote D1 by CI on merge to `main`. Don't run `pnpm db:push` (`drizzle-kit push`) against the remote database — it bypasses the migration history and breaks the next CI run.

**Build:**

```bash
just build
# or: pnpm build
```

## Using Your Own Database

The app runs locally but stores its data in a remote Cloudflare D1 database. Merging to `main` runs the CI workflow, which applies pending D1 migrations to it. That step is skipped until you opt in, so a fresh fork stays green. To point a fork at your own Cloudflare account:

1. Create a D1 database: `pnpm -F pnl-api wrangler d1 create personal-pnl`
2. Replace the `database_id` in `apps/worker/wrangler.jsonc` and `apps/mcp-worker/wrangler.jsonc`, and the fallback ID in `packages/types/drizzle.config.ts`, with the ID it prints.
3. Create a Cloudflare API token with **D1: Edit** on your account.
4. In your GitHub repo, create an environment named `production` (Settings → Environments), restrict its deployment branches to `main`, and add two environment secrets: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
5. Add a repository variable `DEPLOY_ENABLED` with the value `true` (Settings → Secrets and variables → Actions → Variables).

No credentials are stored in this repository — forks never inherit secrets.

## UI Components — shadcn/ui

This project uses [shadcn/ui](https://ui.shadcn.com) with **Tailwind CSS v4** for the React frontend.

### Adding components

Components are not bundled — they live as editable source files in `apps/web/src/components/ui/`. Add new ones with:

```bash
cd apps/web
pnpm dlx shadcn@latest add <component>
# e.g. pnpm dlx shadcn@latest add card input table
```

### Key paths

| Path                          | Purpose                                     |
| ----------------------------- | ------------------------------------------- |
| `apps/web/src/components/ui/` | shadcn component source files               |
| `apps/web/src/lib/utils.ts`   | `cn()` utility (clsx + tailwind-merge)      |
| `apps/web/src/index.css`      | Tailwind CSS v4 entry + theme CSS variables |
| `apps/web/components.json`    | shadcn configuration                        |

### Style

The project uses the **base-nova** style with neutral base color and CSS variable theming. CSS variables are defined in `src/index.css` using `oklch()` color format (Tailwind CSS v4 convention).

### Usage in components

```tsx
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
```

The `@/` alias maps to `apps/web/src/`.

## Monorepo Structure

```
apps/
  web/          # React + Vite SPA → Cloudflare Pages (port 5173 in dev)
  worker/       # Hono + tRPC API → Cloudflare Worker (port 8787 in dev)
packages/
  types/        # @pnl/types — Drizzle schema, Zod validators, shared TS types
  engine/       # @pnl/engine — P&L computation engine (Decimal.js, no raw JS arithmetic)
  hono-helpers/ # Shared Hono middleware and utilities
  tools/        # Dev scripts and CLI (bin/ scripts used in package.json)
  typescript-config/  # Shared tsconfig bases (base, workers, lib, etc.)
turbo/
  generators/   # turbo gen templates for new workers and packages
```

### Type Safety Flow

Types flow in one direction with no manual sync required:

```
packages/types/src/schema.ts  (Drizzle schema)
  → Drizzle infers TypeScript types for all tables
  → Zod schemas validate all inputs (via drizzle-zod)
  → tRPC AppRouter exported from apps/worker
  → apps/web imports AppRouter type only (zero runtime Worker code in browser bundle)
```

The `AppRouter` type is the single contract between frontend and backend.

### Monetary Arithmetic — Decimal.js

All monetary computation uses **Decimal.js** via `@pnl/engine`. Raw JS arithmetic (`+`, `-`, `*`, `/`) on monetary values is **never used** — binary floating-point produces silent errors that corrupt financial totals (`0.1 + 0.2 !== 0.3`).

```
DB read (REAL)  →  new Decimal(value)  →  add() / subtract() / etc.  →  toStorable()  →  DB write
                                                                       →  toDisplay()   →  UI
```

| Import from `@pnl/engine`               | Purpose                                               |
| --------------------------------------- | ----------------------------------------------------- |
| `add`, `subtract`, `multiply`, `divide` | Safe decimal arithmetic                               |
| `safeDivide`                            | Division that returns `null` when denominator is zero |
| `toStorable`                            | Convert `Decimal` → `number` (2 dp) for DB writes     |
| `toDisplay`                             | Format as MXN currency string for UI                  |
| `computePnl`                            | Full P&L calculation from transactions + categories   |

### Configuration Files

- `Justfile` — Convenient aliases for common development tasks
- `pnpm-workspace.yaml` — Defines the pnpm workspace structure (`apps/*`, `packages/*`)
- `turbo.jsonc` — Configures Turborepo pipeline (build, dev, check, deploy)
- `tsconfig.json` — Root TypeScript config with `@pnl/types` path alias and project references
- `.syncpackrc.cjs` — Keeps dependency versions pinned and in sync across packages

## Available Commands

This repository uses a `Justfile` to provide easy access to common commands. You can explore all available commands by running `just --list`.

Here are some key commands:

- `just` - Show a list of available commands.
- `just install` - Install all dependencies.
- `just dev` - Start development server (context-aware: runs `bun runx dev`).
- `just build` - Build all workers (runs `bun turbo build`).
- `just test` - Run tests (runs `bun vitest`).
- `just check` - Check code quality: deps, lint, types, format (runs `bun runx check`).
- `just fix` - Fix code issues: deps, lint, format, workers-types (runs `bun runx fix`).
- `just preview` - Run Workers in preview mode.
- `just deploy` - Deploy workers (runs `bun turbo deploy`).
- `just cs` - Create a new changeset for versioning.
- `just update deps` - Update dependencies across the monorepo with syncpack.
- `just update pnpm` - Update pnpm version.
- `just update turbo` - Update turbo version.
- `just new-worker` (alias: `just gen`) - Generate a new Cloudflare Worker.
- `just new-package` - Generate a new package for sharing code.

For a complete list of available commands, run `just` or see the [Justfile](./Justfile) for more details.

## Linting, Formatting & Git Hooks

This project uses [Oxlint](https://oxc.rs/docs/guide/usage/linter) for linting and [oxfmt](https://github.com/nicolo-ribaudo/oxfmt) for formatting, enforced automatically via [Lefthook](https://lefthook.dev) git hooks.

### npm scripts

| Command             | Description                                                  |
| ------------------- | ------------------------------------------------------------ |
| `pnpm lint`         | Run Oxlint on the entire codebase (config: `.oxlintrc.json`) |
| `pnpm format`       | Auto-fix formatting with oxfmt                               |
| `pnpm format:check` | Check formatting without modifying files                     |
| `pnpm check:types`  | Typecheck every package                                      |
| `pnpm lint:staged`  | Run pre-commit checks on staged files (mirrors the hook)     |
| `pnpm test`         | Run Vitest in watch mode (use this for TDD)                  |

### Git hooks

**Pre-commit** is the only git hook. It runs in parallel via Lefthook and is budgeted at **3 s**:

- Oxlint `--fix` on staged JS/TS files (fixes are re-staged; remaining violations fail the commit)
- oxfmt `--write` on staged files (re-staged automatically)
- Typecheck of every package (`pnpm check:types`, TypeScript 7 native `tsc`)
- Package boundaries with dependency-cruiser (when TS files or `package.json` change)
- Dependency version rules with syncpack (when a `package.json` changes)

TypeScript 7 ships only the native `tsc` and has no JS API. Tools that need the API (dependency-cruiser, `runx build`) get the official `@typescript/typescript6` compatibility package instead, via `pnpm.packageExtensions` in the root `package.json` and an aliased `typescript` dependency in `packages/tools`.

**Tests do not run in hooks.** They run in CI, and on demand with `pnpm test` while doing TDD.
CI (`bun runx ci check`) runs every check across the whole repo, plus the tests.

### Hook setup

Hooks are installed automatically when you run `pnpm install`. If you need to reinstall them manually:

```bash
pnpm exec lefthook install
```

### Bypassing hooks

**Never** use `--no-verify` to skip hooks. If a hook fails, fix the underlying issue:

```bash
# Fix lint issues automatically
pnpm lint

# Fix formatting
pnpm format

# Then re-commit
git add . && git commit -m "your message"
```

## GitHub Actions

CI is a single workflow, `.github/workflows/ci.yml`, triggered on every push. Nothing is deployed — the app runs locally.

- **`check`** (all branches): installs dependencies with pnpm, runs checks/tests (`bun runx ci check`), and applies every D1 migration to a fresh local database as a dry run.
- **`migrate`** (`main` only, after `check` passes): applies pending D1 migrations to the remote database (`pnpm db:push:remote`). Requires the `DEPLOY_ENABLED=true` repository variable and the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets on the `production` environment.

# personal-pnl
