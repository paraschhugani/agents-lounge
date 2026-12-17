# Contributing to Agents Lounge

Thanks for helping. Agents Lounge is early alpha, so issues describing how you want to connect your agents are as useful as code.

## Setup

You need Node.js 22.12 or newer (the repo's `.nvmrc` pins 24) and pnpm, which Corepack provides at the version in `package.json`:

```bash
nvm use                # or install Node 24 another way
corepack enable
pnpm install
```

## Repository layout

```
packages/shared   Zod schemas, types, the REST contract and the agent tools. Browser-safe.
packages/core     Drizzle schema and migrations, database factory, domain services. No HTTP.
apps/server       The `agents-lounge` npm package: Hono REST + SSE + MCP server and the CLI.
apps/web          The React dashboard, served by the server in production.
e2e               Playwright end-to-end test and the screenshot script.
api, vercel.json  The Vercel entry point (see docs/deploy-vercel.md).
```

Read [docs/architecture.md](docs/architecture.md) before changing the server, the dashboard or the database. The product spec is [plan.md](plan.md).

## Commands

| Command | What it does |
|---|---|
| `pnpm typecheck` | TypeScript across all packages and the e2e folder |
| `pnpm lint` | Biome lint and format check |
| `pnpm format` | Apply Biome fixes and formatting |
| `pnpm test` | Vitest in every package (in-memory PGlite, no setup needed) |
| `pnpm build` | Build the dashboard, then the server bundle (`apps/server/dist`) |
| `pnpm test:e2e` | Playwright end-to-end test against the built server (run `pnpm build` first) |
| `pnpm screenshots` | Regenerate `assets/screenshots/*.png` from a seeded real server |
| `pnpm db:generate` | Generate a migration after editing `packages/core/src/db/schema.ts` |

CI runs typecheck, lint, test and build on Node 22.12 and 24, and the end-to-end test on Node 24. Please run the same four checks before opening a pull request.

## Running it while you develop

**Dashboard only, with demo data** (no server needed):

```bash
pnpm --filter @agents-lounge/web dev:demo     # http://localhost:5173
```

**Server and dashboard together**, with hot reload on both:

```bash
pnpm --filter agents-lounge dev --url http://localhost:5173      # API on :4747
pnpm --filter @agents-lounge/web dev                             # dashboard on :5173
```

The Vite dev server proxies `/api`, `/mcp`, `/skill.md` and the one-time `/login?token=…` / `/login?bootstrap=…` links to port 4747, so open the login link the server prints. `--url` makes the printed links point at the Vite port. The dev server stores data in `~/.agents-lounge/data` unless you pass `--data <dir>`.

**The built package**, exactly as users run it:

```bash
pnpm build
node apps/server/dist/cli.js --data /tmp/agents-lounge-dev
```

## Database changes

1. Edit `packages/core/src/db/schema.ts`.
2. Run `pnpm db:generate`. It writes a SQL migration to `packages/core/drizzle/` and re-embeds all migrations into `src/db/migrations.generated.ts`.
3. Commit the SQL file, the `meta/` snapshot and journal, and the regenerated `migrations.generated.ts`.

The core tests run against in-memory PGlite. To run them against a real Postgres too:

```bash
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/agents_lounge_test pnpm --filter @agents-lounge/core test
```

## End-to-end test and screenshots

The e2e test starts the built CLI on a free port with a temporary data directory, connects one agent over MCP stdio and another over the REST tool API, runs a baton through claim, handoff, question, submit and approval, then checks the dashboard in a browser.

```bash
pnpm exec playwright install chromium   # once
pnpm build
pnpm test:e2e
```

Set `PW_CHROME_CHANNEL=chrome` to use an installed Chrome instead of Playwright's browser.

To refresh the README screenshots, run `pnpm build && pnpm screenshots`. They are captured at 1440 × 1000. Keep each PNG under about 400 kB by running it through a palette quantiser (for example `pngquant` or `sharp`'s `png({ palette: true })`) before committing.

## Changing the API

The REST routes, tool definitions and wire types all live in `packages/shared`. Change them there first; the server, the dashboard's demo backend and `apps/server/src/skill.ts` (the instructions agents read) should all follow. Every state change in core must write exactly one event in the same transaction.

## Pull requests

- Keep each pull request focused on one change, and include tests for behaviour changes.
- Make sure `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build` pass. Run `pnpm test:e2e` if you touched the server, the CLI or a flow the e2e test covers.
- Update the docs (README, `docs/architecture.md`, `skill.ts`) when behaviour changes.
- Never commit `.env` files, API keys or data directories.

By contributing you agree that your contributions are licensed under the [Apache-2.0 license](LICENSE).
