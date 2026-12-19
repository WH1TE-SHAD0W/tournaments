# Development and operations

The pnpm workspace is scaffolded (commit `1ed1488`, Refs #70): three packages — `apps/web` (React SPA), `apps/server` (Hono on Node) and `packages/rules` (pure rules) — plus the root `package.json`, `pnpm-workspace.yaml` and `tsconfig.base.json`. Root scripts: `dev`, `build`, `typecheck`, `test`, `e2e`, `seed`, `db:up`, `db:down`; package scripts use `--filter` chains.

## Prerequisites
Node >=20, pnpm >=12 (engines in the root `package.json`), Docker Desktop (local Postgres), the GitHub CLI.

## Local
```
pnpm install
pnpm db:up                        # Postgres 16 in Docker (compose/dev.yml), with unaccent and ICU
pnpm --filter server db:migrate
pnpm seed                         # synthetic Slovak players (PLT-011); refuses a database that holds a tournament (--replace overwrites it)
REFEREE_PIN=… pnpm auto-play -- --seed 7   # rehearsal auto-player (PLT-011 item 2): docs/guide/rehearsal-auto-play.md
pnpm dev                          # server :3000, Vite :5173 (proxies /api and /ws)
REFEREE_PIN=… pnpm load seed      # a fresh database for the load test (LIV-010): load/README.md
LOAD_BASE_URL=http://localhost:3000 REFEREE_PIN=… pnpm load run --smoke   # short load test; the full one is 15 min
pnpm db:down                      # stop local Postgres without removing the volume
```
`DATABASE_URL` has no default (#730). `.env.example` holds the value for the local Postgres that `pnpm db:up` starts (`postgres://tournaments:tournaments@localhost:5432/tournaments`). Copy it to `.env`, then give the value to the shell that runs the command: nothing reads `.env` for you, so use for example `node --env-file=.env` or set `$env:DATABASE_URL` in PowerShell. Without the variable the server, the seed, the admin CLI, the Playwright run (unless `BASE_URL` is set) and the database tests stop with `DATABASE_URL is not set` and never fall back to another database. CI sets the variable in its workflow. Never commit or print `.env` (FAC-016).

The seed and rehearsal scripts (`pnpm seed`, `pnpm auto-play`, `pnpm load seed`, `pnpm load run`) run only against a target they know is not production (PLT-011 AC3, #1007): a database or app address on `localhost`, `127.0.0.1` or `::1` passes, so the local commands above need nothing more. Any other host, whatever its name, is refused unless `ALLOW_SEED=1` is set; only a local or staging shell or `.env` sets it, never production's, and for a staging run from your machine give it on the command line (`ALLOW_SEED=1 pnpm auto-play -- --base-url https://<staging-host> …`, see `docs/runbooks/rehearsals.md` section 1). `NODE_ENV=production` is always refused, so the scripts never run inside the app container. `--allow-prod` (seed and auto-play only) is the one explicit override; never use it.

## Checks
```
pnpm typecheck
pnpm test                         # Vitest: packages/rules + apps/server + apps/web (needs pnpm db:up and DATABASE_URL set, see above)
pnpm e2e                          # Playwright WebKit, phone and TV sizes
pnpm exec vitest run --dir load   # the load test's report arithmetic (LIV-008, LIV-010)
pnpm --filter server db:generate && git status --porcelain apps/server/migrations   # must print nothing
```
`pnpm lint` is not wired yet (the scaffold has no lint script). A schema change needs a new migration: `pnpm --filter server db:generate`, then review the SQL — never edit an applied migration (ADR 0010).

## Environments (ADR 0004, PLT-008)
| | Staging | Production |
|---|---|---|
| Where | its own VM on the DkIT XCP-ng cluster | its own VM on the DkIT XCP-ng cluster |
| Stack (`compose/`) | `staging.yml`: app, Postgres (with named volume `staging_pgdata`), one-off `migrate` container running before app, and two `cloudflared` replicas (`cloudflared-1`, `cloudflared-2`) | `production.yml`: app, Postgres (with named volume `prod_pgdata`), one-off `migrate` container, and two `cloudflared` replicas |
| Image | `ghcr.io/wh1te-shad0w/tournaments:<tag>` (built by GitHub Actions GHCR workflow on push) | same image tag, promoted after staging verification |
| Secrets | `.env` on the VM outside the repository (containing `DATABASE_URL`, `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `REFEREE_COOKIE_SECRET`, `PIN_ENCRYPTION_KEY`, `CLOUDFLARE_TUNNEL_TOKEN`, etc.), readable only by the deploy user | same |

### Deployment and Rollback
The steps (VMs and `.env` in [server-setup.md](runbooks/server-setup.md); deploy, admin accounts, health checks, promotion, rollback and the freeze in [deploy-and-rollback.md](runbooks/deploy-and-rollback.md)) live only in the runbooks. Scripts: `compose/deploy.sh`, `compose/init-env.sh`.
No migrations after 27 December (freeze). Agents never deploy.

## Event day
- `pg_dump` every 15 minutes to another cluster host (PLT-007): `compose/backup.sh <stack>`, run by cron from
  `compose/backup.crontab`; dumps in `backups/periodic/` next to the `.env`, mirrored to `BACKUP_REMOTE`, newest
  `BACKUP_KEEP` (96) kept ([platform-operations.md](guide/platform-operations.md)). Restore steps: to be written and
  tested at the 28 December rehearsal.
- Uptime monitor on the public address and `/health` alerting a phone (PLT-005).
- Printed group sheets at the venue in case the network fails.

## Approvals and accounts (owner's record, no personal data)
| Item | State |
|---|---|
| DkIT IT policy allows this data, including minors', on its cluster (PRV-006) | confirmed by the owner, 2026-12-18 |
| Subdomain chosen; DNS moved from Websupport to Cloudflare (MX, SPF, DKIM copied, DNS only) | open |
| Two admin accounts: who holds them | open |
| iPhone for the 28 December rehearsal | open |

## Scaffold verification (1ed1488, Refs #70)
Results reported by `tester`; this agent does not run tests and does not re-verify them:
- `pnpm install --frozen-lockfile`: clean, lockfile consistent, exit 0
- `pnpm typecheck` (`pnpm -r run typecheck`): PASS — packages/rules, apps/server, apps/web all `tsc --noEmit` done, exit 0
- `pnpm build` (`pnpm -r run build`): PASS — packages/rules tsc, apps/web vite build, apps/server tsc, exit 0
- `pnpm test` (`pnpm -r run test`): no test files yet (placeholder echo), expected at scaffold stage, exit 0
