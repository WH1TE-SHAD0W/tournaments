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

## Environments (ADR 0004, PLT-008)
| | Staging | Production |
|---|---|---|
| Where | its own VM on the DkIT XCP-ng cluster | its own VM on the DkIT XCP-ng cluster |
| Stack (`compose/`) | `staging.yml`: app, Postgres (with named volume `staging_pgdata`), one-off `migrate` container running before app, and two `cloudflared` replicas (`cloudflared-1`, `cloudflared-2`) | `production.yml`: app, Postgres (with named volume `prod_pgdata`), one-off `migrate` container, and two `cloudflared` replicas |
| Image | `ghcr.io/wh1te-shad0w/tournaments:<tag>` (built by GitHub Actions GHCR workflow on push) | same image tag, promoted after staging verification |
| Secrets | `.env` on the VM outside the repository (containing `DATABASE_URL`, `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `REFEREE_COOKIE_SECRET`, `CLOUDFLARE_TUNNEL_TOKEN`, etc.), readable only by the deploy user | same |

### Deployment and Rollback
1. **Cloudflare Tunnel:** Two replicas of `cloudflared` run in each stack, connecting outbound via `CLOUDFLARE_TUNNEL_TOKEN` to Cloudflare's edge. No inbound ports are open at DkIT (PLT-008 item 5).
2. **Deploying:** Update the clone (`git pull`), then run `sh compose/deploy.sh <staging|production> <image-tag>`. The script checks the `.env` and the Compose file, takes a backup of the database, runs the one-off `migrate` service before the new `app` starts, waits for the health check and records the tag. `IMAGE_TAG` is set by the script and is not kept in the `.env`. The first time, create the `.env` with `sh compose/init-env.sh`. If a deploy fails, the script prints the status, the last log lines and the exact command to go back.
3. **Rolling back:** Run `sh compose/deploy.sh <stack> previous --skip-backup` (or give the tag). `previous` always means the last healthy tag. Migrations that already ran are not undone, so old code must cope with the new schema. To put a backup back, use `sh compose/restore.sh <stack> <backup-file> --yes-replace-all-data`; this replaces all data.
4. **No migrations after 27 December** freeze. Agents never deploy.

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
