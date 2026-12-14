# Development and operations

The pnpm workspace is scaffolded (commit `1ed1488`, Refs #70): three packages — `apps/web` (React SPA), `apps/server` (Hono on Node) and `packages/rules` (pure rules) — plus the root `package.json`, `pnpm-workspace.yaml` and `tsconfig.base.json`. Root scripts: `dev`, `build`, `typecheck`, `test`, `e2e`, `seed`, `db:up`, `db:down`; package scripts use `--filter` chains.

## Prerequisites
Node >=20, pnpm >=12 (engines in the root `package.json`), Docker Desktop (local Postgres), the GitHub CLI.

## Local
```
pnpm install
pnpm db:up                        # Postgres 16 in Docker (compose/dev.yml), with unaccent and ICU
pnpm --filter server db:migrate
pnpm seed                         # synthetic Slovak players (PLT-011)
pnpm dev                          # server :3000, Vite :5173 (proxies /api and /ws)
pnpm db:down                      # stop local Postgres without removing the volume
```
Configuration comes from `.env` (copy `.env.example`, which defines `DATABASE_URL` for local Postgres; never commit or print `.env`, FAC-016).

## Checks
```
pnpm typecheck
pnpm test                         # Vitest: packages/rules + apps/server (needs pnpm db:up)
pnpm e2e                          # Playwright WebKit, phone and TV sizes
pnpm --filter server db:generate && git status --porcelain apps/server/migrations   # must print nothing
```
`pnpm lint` is not wired yet (the scaffold has no lint script). A schema change needs a new migration: `pnpm --filter server db:generate`, then review the SQL — never edit an applied migration (ADR 0010).

## Environments (ADR 0004)
| | Staging | Production |
|---|---|---|
| Where | its own VM on the DkIT XCP-ng cluster | its own VM on the DkIT XCP-ng cluster |
| Stack | `compose/` : app, Postgres, `migrate`, `cloudflared` × 2 | same |
| Image | `ghcr.io/<owner>/tournaments:<sha>` from GitHub Actions | same tag, after staging |
| Secrets | `.env` on the VM, readable only by the deploy user | same |

Deploy: change the image tag in Compose or Arcane and restart. Rollback: the previous tag. No
migrations after 27 December. Agents never deploy.

## Event day
- `pg_dump` every 15 minutes to another cluster host (PLT-007); restore steps: to be written and
  tested at the 28 December rehearsal.
- Uptime monitor on the public address and `/health` alerting a phone (PLT-005).
- Printed group sheets at the venue in case the network fails.

## Approvals and accounts (owner's record, no personal data)
| Item | State |
|---|---|
| DkIT IT policy allows this data, including minors', on its cluster (PRV-006) | open |
| Subdomain chosen; DNS moved from Websupport to Cloudflare (MX, SPF, DKIM copied, DNS only) | open |
| Two admin accounts: who holds them | open |
| iPhone for the 28 December rehearsal | open |

## Scaffold verification (1ed1488, Refs #70)
Results reported by `tester`; this agent does not run tests and does not re-verify them:
- `pnpm install --frozen-lockfile`: clean, lockfile consistent, exit 0
- `pnpm typecheck` (`pnpm -r run typecheck`): PASS — packages/rules, apps/server, apps/web all `tsc --noEmit` done, exit 0
- `pnpm build` (`pnpm -r run build`): PASS — packages/rules tsc, apps/web vite build, apps/server tsc, exit 0
- `pnpm test` (`pnpm -r run test`): no test files yet (placeholder echo), expected at scaffold stage, exit 0
