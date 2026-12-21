# Platform: deploy, health and backups

**What it is for.** Knowing whether the app is up, putting a new version on staging or production, going back to the
previous one, and rehearsing with fake players. The step-by-step work on the servers is in the runbooks; this page says
what exists and where to look. It uses placeholders such as `<staging-host>`, never real hosts.

## Deploy and roll back
The app runs as one Docker image built by GitHub Actions, in Docker Compose on two VMs (staging and production)
behind Cloudflare Tunnel.
1. Deploy a tag to staging, check it, then promote the same tag to production:
   [deploy-and-rollback.md](../runbooks/deploy-and-rollback.md). Staging is deployed automatically by one
   pipeline run per push to `main`: checks, then tests, then the image push, then the staging deploy on a
   self-hosted runner on the staging VM (`.github/workflows/main.yml`, calling `.github/workflows/pipeline.yml`;
   runbook section 2.0a). Pull requests run the same checks and tests from `.github/workflows/pr.yml`, with no
   deploy. A manual run from the Actions tab takes an optional full SHA that must be on `main` and deploys its image
   only; without one it runs the whole chain. Production is always deployed by hand.
2. To go back, redeploy the previous tag: the **ROLLBACK** section at the top of the same runbook. A version that ran a
   database migration needs the extra steps there.
3. Setting up the VMs, the tunnels, mail and the `.env` files the first time:
   [server-setup.md](../runbooks/server-setup.md).

No database migrations after the 27 December freeze.

## Is it healthy?
`<event-address>/health` answers `200` when the database answers, the migrations are applied and the live connection to
the database is up, and `503` otherwise. Check it after every deploy:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://<staging-host>/health
```

The expected output is `200`. The deploy script's own check is weaker (#820): trust `/health`, not the script's
"healthy" line.

## Restore a backup
`compose/restore.sh <stack> <backup file>` brings back one backup of that stack, written by `deploy.sh` (`backups/`)
or by the 15-minute job (`backups/periodic/`), both next to the `.env`. The step-by-step use is #228; until it is written and tried at the rehearsal
(#252), do not restore on event day.
- Before it changes anything it checks the `.env`, that the file is `<stack>-<UTC time>.dump` with mode 600 and yours,
  that a healthy tag is recorded and that Postgres runs, that `DATABASE_URL` names the same database as `POSTGRES_DB`, checks the Compose file as `deploy.sh` does (valid, no
  published port), and takes the same lock as `deploy.sh`, so no deploy runs and the 15-minute backup skips meanwhile.
- A database that holds tables is replaced only when you type the stack's name, or with `--confirm <stack>`.
- It restores into a **new, empty** database first, in one transaction, stopping at the first error; the site stays up.
  A file that fails (cut off, damaged) changes nothing: the new database is removed and the site keeps running.
- Only then it stops the app, swaps the two databases by renaming them, starts the stack (migrations run first) and waits
  for the health check. The database before stays as `<name>_before_<time>`; the script prints how to go back
  (`--go-back <name>_before_<time>`) and how to remove it later. It never removes it itself.
- **A restore brings back every player and detail deleted since the backup** (PRV-003, PRV-004): repeat those
  deletions right after it. The kept database holds personal data too: remove it once you no longer need it.
- Errors show exit codes and database names only, never row values. If it is stopped half-way, it prints how to
  remove the new database it made (empty or half restored; the site still runs on the old one).

## Error reports (Sentry)
When the server's `.env` has `SENTRY_DSN`, errors go to that Sentry project: the browser's errors, and every server
error that answered `500` (one report each, next to its log line). Without it nothing is sent. A server report holds the
error's class, its database code (for example `42P01`), the stack frames, the method and the path with tokens masked.
It never holds the error's message, the request body, the query string, cookies, headers or the host name, so look up
the details in the server's log by the time and the path.

## Rehearse with fake players
- `pnpm seed` fills a development database with synthetic Slovak players ([quick-start.md](quick-start.md)).
- `pnpm auto-play` plays the called matches through the real referee pages so the TV, standings and bracket move
  ([rehearsal-auto-play.md](rehearsal-auto-play.md)). Both refuse production.

## When something goes wrong
- **The public address gives `502` or Cloudflare error `1033`.** The tunnel is down; see
  [server-setup, 8.7](../runbooks/server-setup.md#87-from-outside).
- **`/health` gives `503`.** The deploy is not healthy, whatever the script printed. Roll back to the last healthy tag.
- **Every screen says the live connection is down.** The screens keep working by asking every 3 seconds. Check
  `/health`.

## Backups every 15 minutes (PLT-007 item 1)
`compose/backup.sh <stack>` makes one dump of the running database and copies it to the backup host; on event day cron
runs it every 15 minutes (`compose/backup.crontab`).
- Each dump is `backups/periodic/<stack>-<UTC time>.dump` next to the `.env` (custom format, mode 600, checked with
  `pg_restore --list`). The newest `BACKUP_KEEP` are kept (default 96, 24 hours); older ones are deleted.
- The copy is rsync over SSH to `BACKUP_REMOTE` (`user@host:/folder`), with the key `backup_ed25519` (mode 600) and the
  pinned host key `backup_known_hosts` next to the `.env`. Once the VM holds the full `BACKUP_KEEP`, the backup host
  holds exactly the same dumps of that stack: a dump rotated out on the VM is deleted there too. With fewer on the VM (a
  rebuilt VM, a lost folder) nothing is deleted there. Other files in that folder are left alone.
- Needs rsync on both hosts, and the deploy user in the `docker` group. `BACKUP_REMOTE` is added to
  `/srv/tournaments/.env` by hand (`init-env.sh` does not ask for it). Preparing the backup host, the key and the cron
  line step by step: [backup-and-monitoring.md](../runbooks/backup-and-monitoring.md) (the backup host is #91).
- It never starts the database and skips its run while a deploy holds the deploy lock (the deploy takes its own
  backup). A deploy that starts during a dump can make that one run fail; the next run 15 minutes later is normal.
- One log line per run: `ok: ...`, `FAILED: ...` (exit code 1, nothing new kept) or `NOT COPIED: ...` (exit code 2,
  the dump is on the VM only; the next run copies it). No password, host name or player data is printed.
- Every dump holds personal data. A player deleted on event day stays in the dumps taken before the deletion until
  they age out (24 hours by default); dumps taken afterwards hold no trace of them (PRV-004 item 2). The same holds for
  age, sex, phone and email after the event-data removal (PRV-003): dumps age out only while cron runs, so when cron is
  turned off after the event, the dumps left on both hosts must be deleted by hand.

## Cluster watchdog (PLT-016)
On each production cluster node, `tournaments-watchdog` (systemd, on the VM, not in a container) takes the node out of
the Cloudflare tunnel while its app is unhealthy and puts it back once it is healthy.
- Every second it reads the Docker health of `tournaments_cluster_app`. Not healthy (unhealthy, starting, or no app
  container) and `tournaments_cluster_cloudflared` running: it stops cloudflared (2 s stop deadline), so the tunnel is
  off within about 3 s. Healthy and cloudflared stopped: it starts it again.
- It touches only those two containers, never Postgres, Patroni or etcd, and never runs `docker compose`.
- `journalctl -u tournaments-watchdog` shows one line per change, such as `app unhealthy: tunnel off` or
  `app healthy: tunnel on`; a stop or start that keeps failing is shown once (`... tunnel stop failed`).
- Ansible (#1355) installs the script as `/usr/local/bin/tournaments-watchdog` and the unit from
  `compose/cluster/watchdog/`. To keep a node out of the tunnel by hand, stop the watchdog first
  (`systemctl stop tournaments-watchdog`), or it starts cloudflared again once the app is healthy.

## Not built yet
- The backup target (#91) and the restore test at the rehearsal (#252). The restore steps are in
  [development.md](../development.md#restore-a-dump-into-an-empty-database-plt-007-item-2); until #252 has tried them,
  do not restore a dump on event day.
- The external uptime monitor (PLT-005 item 2: #282).
- The runbook for the event day (#682). Backups and monitoring step by step:
  [backup-and-monitoring.md](../runbooks/backup-and-monitoring.md).
