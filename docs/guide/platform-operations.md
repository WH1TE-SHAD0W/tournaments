# Platform: deploy, health and backups

**What it is for.** Knowing whether the app is up, putting a new version on staging or production, going back to the
previous one, and rehearsing with fake players. The step-by-step work on the servers is in the runbooks; this page says
what exists and where to look. It uses placeholders such as `<staging-host>`, never real hosts.

## Deploy and roll back
The app runs as one Docker image built by GitHub Actions, in Docker Compose on two VMs (staging and production)
behind Cloudflare Tunnel.
1. Deploy a tag to staging, check it, then promote the same tag to production:
   [deploy-and-rollback.md](../runbooks/deploy-and-rollback.md).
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
`compose/restore.sh <stack> <backup file>` brings back one backup of that stack, as `deploy.sh` writes them to
`backups/` next to the `.env`. The step-by-step use is #228; until it is written and tried at the rehearsal
(#252), do not restore on event day.
- Before it changes anything it checks the `.env`, that the file is `<stack>-<UTC time>.dump` with mode 600 and yours,
  that a healthy tag is recorded and that Postgres runs, that `DATABASE_URL` names the same database as `POSTGRES_DB`, checks the Compose file as `deploy.sh` does (valid, no
  published port), and takes the same lock as `deploy.sh`, so no deploy runs meanwhile.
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

## Not built yet
- Backups every 15 minutes to another host (PLT-007: #205), the backup target (#91), the restore runbook (#228) and its
  test at the rehearsal (#252). Until they are merged and tried, do not restore a dump yourself.
- The external uptime monitor (PLT-005 item 2: #282) and server error reports to Sentry (#124).
- The runbooks for backups and monitoring (#680) and for the event day (#682).
