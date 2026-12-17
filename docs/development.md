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
pnpm test                         # Vitest: packages/rules + apps/server + apps/web (needs pnpm db:up; the web tests also need the database, set DATABASE_URL)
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
2. **Deploying:** Change `IMAGE_TAG` (or `APP_IMAGE`) in the stack's `.env` file or via Arcane UI management, then restart or re-pull/up the stack (e.g. `docker compose -f staging.yml up -d`). The one-off `migrate` service runs database migrations successfully before the new `app` container starts.
3. **Rolling back:** Revert `IMAGE_TAG` in `.env` to the previous known-good image tag and re-deploy. Note that database schema migrations applied prior cannot be automatically rolled back if breaking, but non-breaking backward-compatible changes allow seamless version rollback.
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
