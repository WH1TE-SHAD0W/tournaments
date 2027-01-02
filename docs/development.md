# Development and operations

The pnpm workspace is scaffolded (commit `1ed1488`, Refs #70): three packages — `apps/web` (React SPA), `apps/server` (Hono on Node) and `packages/rules` (pure rules) — plus the root `package.json`, `pnpm-workspace.yaml` and `tsconfig.base.json`. Root scripts now: `dev`, `build`, `typecheck`, `lint`, `format:check`, `test`, `e2e`, `seed`, `auto-play`, `load`, `db:up`, `db:down`; package scripts use `--filter` chains.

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
pnpm lint                         # ESLint over the whole repository (eslint.config.mjs); a CI check
pnpm typecheck                    # every package, plus e2e/ and load/
pnpm --filter web run check:i18n  # Slovak keys and code agree both ways (I18N-001); a CI check
pnpm test                         # Vitest: packages/rules + apps/server + apps/web (the server tests need pnpm db:up and DATABASE_URL set, see above)
pnpm e2e                          # Playwright WebKit, phone and TV sizes
pnpm exec vitest run --dir load   # the load test's report arithmetic (LIV-008, LIV-010)
pnpm --filter server db:generate && git status --porcelain apps/server/migrations   # must print nothing
```
`node factory/scripts/run-tests.mjs <package>` (`server`, `web` or `rules`) runs one package's Vitest suite and records the result for the commit; agents run it before they push. In a linked git worktree it tests against that worktree's own database (#948), so several worktrees can run the database tests at the same time without counting each other's rows:
- The name is `tournaments_<worktree folder>` (lowercase; every run of other characters becomes one `_`; at most 63 characters; `tournaments_worktree` if nothing is left), on the same server `DATABASE_URL` names. It is created when missing and never dropped; remove old ones by hand.
- The role in `DATABASE_URL` needs `CREATEDB`. The database tests need it anyway, because each creates a fresh database of its own.
- The main checkout keeps the database `DATABASE_URL` names. Without `DATABASE_URL` nothing is chosen for you and the tests stop as above.
- The log names the database, never the URL. A failed run with no failed test ends with a `REASON:` line saying why, for example a file that failed to run or never reported, a run cut before its end, or a crash.

`pnpm format:check` runs Prettier (`.prettierrc`); CI does not run it, and most files do not pass it yet. A schema change needs a new migration: `pnpm --filter server db:generate`, then review the SQL — never edit an applied migration (ADR 0010).

## Environments (ADR 0026, ADR 0027, PLT-008, PLT-015)
| | Staging | Production (the cluster) | Production fallback |
|---|---|---|---|
| Where | its own VM on the DkIT XCP-ng cluster | three VMs (`pg1`, `pg2`, `pg3`), each meant to be on a different physical host | one VM, only after a no-go of the failover drill or when two cluster nodes are lost |
| Stack (`compose/`) | `staging.yml`: app, Postgres (with named volume `staging_pgdata`), one-off `migrate` container running before app, and two `cloudflared` replicas (`cloudflared-1`, `cloudflared-2`) | `cluster/cluster.yml` on every VM: Tailscale, an etcd member, Postgres under Patroni, HAProxy, a one-off `migrate`, the app and one `cloudflared` with the production tunnel token | `production.yml`: app, Postgres (with named volume `prod_pgdata`), one-off `migrate` container, and two `cloudflared` replicas |
| Image | `ghcr.io/wh1te-shad0w/tournaments:<tag>` (built and pushed by the main pipeline) | the same app image tag, plus `ghcr.io/wh1te-shad0w/tournaments-patroni:<tag>` | the same app image tag |
| Deploy | the main pipeline, or `compose/deploy.sh staging <sha>` | `compose/ansible/cluster-deploy.yml`, one node at a time ([cluster.md](runbooks/cluster.md)) | `compose/deploy.sh production <sha>` |
| Secrets | `.env` on the VM outside the repository (containing `DATABASE_URL`, `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `REFEREE_COOKIE_SECRET`, `PIN_ENCRYPTION_KEY`, `CLOUDFLARE_TUNNEL_TOKEN`, etc.), readable only by the deploy user | one `prod.env` from `compose/cluster/init-prod-env.sh`, outside the repository; Ansible writes it with the per-node lines into each VM's `.env` (mode 600) | as staging, from `compose/init-env.sh production` |
| Backups | every 5 minutes by cron, encrypted, to the private EU bucket | every 5 minutes by `tournaments-backup.timer`, from one standby, encrypted, to the bucket | as staging |

### Deployment and Rollback
The steps (VMs and `.env` in [server-setup.md](runbooks/server-setup.md); deploy, admin accounts, health checks, promotion, rollback and the freeze in [deploy-and-rollback.md](runbooks/deploy-and-rollback.md)) live only in the runbooks. Scripts: `compose/deploy.sh`, `compose/init-env.sh`.
No migrations after 27 December (freeze). Agents never deploy.

## Event day
- `pg_dump` every 5 minutes, encrypted on the VM with age and uploaded to the private EU bucket (PLT-007): on the
  cluster by `tournaments-backup.timer` from one standby, on a single node by `compose/backup.sh <stack>` from
  `compose/backup.crontab`; dumps also in `backups/periodic/` next to the `.env`, newest `BACKUP_KEEP` (288) kept
  ([platform-operations.md](guide/platform-operations.md#backups-every-5-minutes-plt-007-item-1),
  [backup-and-monitoring.md](runbooks/backup-and-monitoring.md)). Restore steps for a single node:
  [below](#restore-a-dump-into-an-empty-database-plt-007-item-2); for the cluster: [cluster.md](runbooks/cluster.md),
  section 7. To be tried in the failover drill and at the 28 December rehearsal (#252).
- The production cluster's event-day rules (no deploys, no switchovers, `cluster-status.yml` every hour):
  [cluster.md](runbooks/cluster.md), section 11.
- Uptime monitor on the public address and `/health` alerting a phone (PLT-005).
- Printed group sheets at the venue in case the network fails.

## Restore a dump into an empty database (PLT-007 item 2)
These steps are for a **single-node** stack (staging, or the production fallback `compose/production.yml`). The
production cluster restores with [cluster.md](runbooks/cluster.md), section 7.

**Not tried yet** on staging: the owner tries these steps at the 28 December rehearsal and notes the time (#252). Until
then, do not restore on event day. Step 3 needs a deployed version that holds `compose/restore.sh` (#748): check with
`ls /srv/tournaments/repo/compose/restore.sh`. Run every command on the stack's VM as the deploy user, in bash (its login
shell). Never paste a dump, a log line with a name, or an `.env` value into an issue or a chat: dumps hold personal data.

Placeholders: `<stack>` is `staging` or `production`, `<sha>` the healthy tag from `/srv/tournaments/.deploy-<stack>.tags`
(the `healthy=` line). The shorthand for the stack's Compose commands is the one from
[server-setup.md](runbooks/server-setup.md):

```sh
dc() { IMAGE_TAG=<sha> docker compose -p tournaments-<stack> --env-file /srv/tournaments/.env -f /srv/tournaments/repo/compose/<stack>.yml "$@"; }
```

Always run `pg_restore` and `psql` through `dc exec`, inside the stack's Postgres container. A newer client installed on
the VM itself can send settings that Postgres 16 refuses (`unrecognized configuration parameter "transaction_timeout"`).

### 1. Pick the dump
The dumps are custom-format files named `<stack>-<UTC time>.dump`, mode 600, in two folders:

```sh
ls -lt /srv/tournaments/backups/periodic/ | head -n 6    # the 5-minute job (compose/backup.sh)
ls -lt /srv/tournaments/backups/ | head -n 6             # the ones deploy.sh takes before each deploy
```

You see the newest files first, each `-rw-------` (the second list also shows the `periodic` folder). Times are UTC
(Slovakia is UTC+1 in December). Take the newest one from **before** the problem and keep its full path:

```sh
F=/srv/tournaments/backups/periodic/<stack>-<UTC time>.dump
```

`F` lives only in this shell: set it again if you open a new one.

If the VM has lost its dumps, take one from the bucket: download and decrypt it on your machine with the offline age
key ([backup-and-monitoring.md](runbooks/backup-and-monitoring.md#6-test-a-restore-252-plt-007-item-2), 6.1), then
copy it to the VM, owned by the deploy user, mode 600:

```sh
scp ~/restore/<stack>-<UTC time>.dump <ssh-user>@<vm-address>:/tmp/<stack>-<UTC time>.dump
ssh -t <ssh-user>@<vm-address> 'sudo install -m 600 -o <deploy-user> -g <deploy-user> /tmp/<stack>-<UTC time>.dump /srv/tournaments/backups/periodic/ && rm -f /tmp/<stack>-<UTC time>.dump'
```

Then set `F` to that file. Until 21 December 2026 the dumps were also copied to a backup host with rsync; that copy is
gone, and the bucket holds only encrypted files.

### 2. Check the dump without touching the site (the rehearsal test)
This restores the dump into a new, empty database next to the live one, counts what came back and removes it again.
The site keeps running on its own database the whole time. The user and database names come from the container's own
settings (`POSTGRES_USER` in the `.env`, default `tournaments`).

```sh
dc exec -T postgres pg_restore --list < "$F" > /dev/null && echo readable
dc exec -T postgres sh -c 'createdb -U "$POSTGRES_USER" tournaments_check'
time dc exec -T postgres sh -c 'pg_restore --exit-on-error --single-transaction --no-owner -U "$POSTGRES_USER" -d tournaments_check' < "$F" > /dev/null 2>&1; echo "exit code $?"
dc exec postgres sh -c 'psql -U "$POSTGRES_USER" -d tournaments_check -Atc "select count(*) from players; select count(*) from matches; select count(*) from drizzle.__drizzle_migrations"'
```

You see `readable`, then `real ...` from `time`, `exit code 0` and three numbers: the players, the matches and the
migrations in the dump. Note the `real` time for #252.

- `pg_restore --list` fails: the file is cut off or not a dump. Take an older one.
- The restore's exit code is not 0: nothing was restored (one transaction). Remove the check database (below), take an
  older dump and start this step again.
- `createdb` says `database "tournaments_check" already exists`: an earlier check was not removed. Remove it (below)
  first.

Then remove the check database (it holds personal data):

```sh
dc exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" tournaments_check'
```

### 3. Bring the dump back for real
Only when the live data is wrong or gone, and the dump passed step 2. The command restores into a new, empty database
first, while the site stays up, and only then swaps it in. The old database is kept.

```sh
sh /srv/tournaments/repo/compose/restore.sh <stack> "$F" --env-file /srv/tournaments/.env
```

It asks you to type the stack's name, then prints each step. You should see `Restored <n> tables into ...`,
`Stopping the app...`, `Swapped: ...` and finally `Restored <stack> from <file>. The app is healthy.` The site is down
from `Stopping the app...` until the app is healthy again: the migrations and the health check, up to about two
minutes. Then check `/health` from outside, as after a deploy
([platform-operations.md](guide/platform-operations.md#is-it-healthy)).

Every message of the script starts with `restore:`.

| What you see | What it means and what to do |
|---|---|
| `... Nothing was changed.`, or a check of the `.env`, the file (`not found`, `not a backup of <stack>`, `must have mode 600`, `must belong to the user`, `is empty`) or the tag (`no healthy tag is recorded`) | It stopped before changing anything. Fix what it names and run it again. A wrong file name: set `F` again (step 1). |
| `a deploy or restore of <stack> is running` | Wait until it ends. The 5-minute backup skips its runs meanwhile. |
| `the restore failed (pg_restore exit code N). The site still runs on ..., unchanged.` or `the backup restored no tables. ...` | The dump does not restore. Take an older one (step 2 first). |
| `the app did not stop ... Nothing was swapped; start it with: ...` | Run the `deploy.sh` command it printed to start the app again on the old database. Then the leftover `_restore_` database: see the last row. |
| `The swap failed (psql exit code N) ... nothing was swapped.` | The old database still runs; the script started the app again or printed how. Remove the leftover database with the command it printed. |
| `RESTORE FAILED: ... on the restored database.` | The swap happened but the app is not healthy. Run the `--go-back` command it printed: it puts the database before back. |
| `Stopped before the swap: the new database ..._restore_<time> is left over` (after Ctrl-C or a closed session) | The site runs on the old database. Remove the leftover with the command it printed. |

**Right after a restore, repeat every deletion made since the dump was taken:** a "delete this player" and the
removal of age, sex, phone and email (PRV-003, PRV-004). The restore brought them back.

The database before stays as `tournaments_before_<time>`. When you are sure you do not need it, remove it with the
command the script printed. It holds personal data.

### 4. A new VM
If the VM itself is gone: set up a new one ([server-setup.md](runbooks/server-setup.md)) and deploy the last healthy
tag ([deploy-and-rollback.md](runbooks/deploy-and-rollback.md)). Set the backup up again: age, rclone,
`backup_rclone.conf` and the two `.env` lines ([backup-and-monitoring.md](runbooks/backup-and-monitoring.md), step 2).
Then take a dump from the bucket (step 1) and do steps 2 and 3. The fresh database already holds the migration
tables, so the script asks for the stack's name as usual.

## Approvals and accounts (owner's record, no personal data)
| Item | State |
|---|---|
| DkIT IT policy allows this data, including minors', on its cluster (PRV-006) | confirmed by the owner, 2026-12-18 |
| Subdomain chosen; DNS moved from Websupport to Cloudflare (MX, SPF, DKIM copied, DNS only) | open |
| Two admin accounts: who holds them | open |
| iPhone for the 28 December rehearsal | open |

## Google Stitch (agents only, optional)
The app never uses it. `STITCH_API_KEY` in `.env` is the key for the MCP server in `.mcp.json`; without it Stitch shows as
failed in `/mcp` and nothing else is affected.

Claude Code does not read `.env` by itself. Start it with the values loaded, on any system:

```bash
node --env-file=.env -e "require('child_process').spawnSync('claude', { stdio: 'inherit', shell: true })"
```

In a Claude cloud session there is no `.env`: save the key on the environment as a network secret for
`stitch.googleapis.com`, header `X-Goog-Api-Key`.

`.mcp.json` connects Claude Code to Stitch, for exploring layouts before a screen is designed. Claude Code asks
once before it uses a project's MCP server. What Stitch makes is a reference only: screens still come from
`design/v0/` (ADRs 0012, 0015), and its HTML is never pasted into the app. The factory's agents have no
Stitch tools; only the main session does. OpenCode and Antigravity are not connected.

## Scaffold verification (1ed1488, Refs #70)
A record of the scaffold commit only; the scripts have grown since (see Checks above). Results reported by `tester`; this agent does not run tests and does not re-verify them:
- `pnpm install --frozen-lockfile`: clean, lockfile consistent, exit 0
- `pnpm typecheck` (`pnpm -r run typecheck`): PASS — packages/rules, apps/server, apps/web all `tsc --noEmit` done, exit 0
- `pnpm build` (`pnpm -r run build`): PASS — packages/rules tsc, apps/web vite build, apps/server tsc, exit 0
- `pnpm test` (`pnpm -r run test`): no test files yet (placeholder echo), expected at scaffold stage, exit 0
