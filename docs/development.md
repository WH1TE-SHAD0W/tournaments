# Development and operations

Commands arrive with the scaffold (wave 1); until then this page is the target.

## Prerequisites
Node 22 LTS, pnpm 9, Docker Desktop (local Postgres), the GitHub CLI.

## Local
```
pnpm install
pnpm db:up                        # Postgres 17 in Docker, with unaccent and ICU
pnpm --filter server db:migrate
pnpm seed                         # synthetic Slovak players (PLT-011)
pnpm dev                          # server :3000, Vite :5173 (proxies /api and /ws)
```
Configuration comes from `.env` (copy `.env.example`; never commit or print `.env`, FAC-016).

## Checks
```
pnpm lint
pnpm typecheck
pnpm test                         # Vitest: packages/rules + apps/server (needs pnpm db:up)
pnpm e2e                          # Playwright WebKit, phone and TV sizes
pnpm --filter server db:generate && git status --porcelain apps/server/migrations   # must print nothing
```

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
