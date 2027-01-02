# Platform: deploy, health and backups

**What it is for.** Knowing whether the app is up, putting a new version on staging or production, going back to the
previous one, and rehearsing with fake players. The step-by-step work on the servers is in the runbooks; this page says
what exists and where to look. It uses placeholders such as `<staging-host>`, never real hosts.

## Deploy and roll back
The app runs as one Docker image built by GitHub Actions, in Docker Compose behind Cloudflare Tunnel: **staging** on
one VM (`compose/staging.yml`), **production** on a three-node cluster (`compose/cluster/cluster.yml`: Postgres under
Patroni, etcd, HAProxy, the app and one `cloudflared` per VM, over Tailscale; PLT-015, ADR 0027). If the cluster fails
its drill, production runs on one VM instead (`compose/production.yml`, the fallback).
1. Deploy a tag to staging, check it, then deploy the same tag to production. Staging:
   [deploy-and-rollback.md](../runbooks/deploy-and-rollback.md). The production cluster: `cluster-deploy.yml`, one node
   at a time, replicas first ([cluster.md](../runbooks/cluster.md), section 5); the single-node fallback: the same
   runbook as staging. Staging is deployed automatically by one
   pipeline run per push to `main`: checks, then tests, then the image push, then the staging deploy on a
   self-hosted runner on the staging VM (`.github/workflows/main.yml`, calling `.github/workflows/pipeline.yml`;
   runbook section 2.0a). Pull requests run the same checks and tests from `.github/workflows/pr.yml`, with no
   deploy. A manual run from the Actions tab takes an optional full SHA that must be on `main` and deploys its image
   only; without one it runs the whole chain. Production is always deployed by hand.
2. To go back, redeploy the previous tag: the **ROLLBACK** section at the top of the same runbook; on the cluster
   `cluster-deploy.yml -e image_tag=previous` ([cluster.md](../runbooks/cluster.md), 5.3). A version that ran a
   database migration needs the extra steps there.
3. Setting up the VMs, the tunnels, mail and the `.env` files the first time:
   [server-setup.md](../runbooks/server-setup.md); the production cluster from three empty VMs with one Ansible run:
   [cluster.md](../runbooks/cluster.md), sections 2 to 4.

No database migrations after the 27 December freeze, except the SSTZ ones (#1648, #1655), which only add tables and columns, so
going back to the previous version still works.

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
or by the 5-minute job (`backups/periodic/`), both next to the `.env`, on a **single-node** stack. A dump from the
bucket is decrypted on your machine first ([backup-and-monitoring.md](../runbooks/backup-and-monitoring.md), step 6).
The production cluster restores differently: [cluster.md](../runbooks/cluster.md), section 7. Until a restore has been
tried (the drill, #252), do not restore on event day.
- Before it changes anything it checks the `.env`, that the file is `<stack>-<UTC time>.dump` with mode 600 and yours,
  that a healthy tag is recorded and that Postgres runs, that `DATABASE_URL` names the same database as `POSTGRES_DB`, checks the Compose file as `deploy.sh` does (valid, no
  published port), and takes the same lock as `deploy.sh`, so no deploy runs and the 5-minute backup skips meanwhile.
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

## Container logs
Every container keeps at most 3 log files of 10 MB (`x-log-limit` in each Compose file, PLT-005 item 3), so logs cannot
fill a VM's disk; the oldest lines go first. To check a VM:
`docker inspect -f '{{.Name}} {{json .HostConfig.LogConfig}}' $(docker ps -aq)`. A container gets the limit when it is
created again.

**The logs of all nodes together** (PLT-005 item 5): `compose/logs.sh`, run on the owner's machine, reads one service's
log on each node over SSH and prints the lines in order of time, each with its node's name. `--grep` keeps the lines with
a text such as a request id, `--since` those since a time. It only reads. The nodes' addresses come from a file outside
the repository. The steps: [cluster.md, 5.7](../runbooks/cluster.md#57-read-the-logs-of-all-nodes-together-plt-005-item-5).

## Error reports (Sentry)
When the server's `.env` has `SENTRY_DSN`, errors go to that Sentry project: the browser's errors, and every server
error that answered `500` (one report each, next to its log line), also one inside sign-in. Without it nothing is sent. A server report holds
the error's class, its database code (for example `42P01`), the stack frames, the method and the path with tokens
masked. A public answer that does not match its own rules is not sent; its report names the wrong fields (`issues`),
never their values. While the database is away or too busy (no free connection, or a query longer than 5 seconds),
requests answer `503`. Each has its log line (`database not available for a request`), and Sentry gets at most one report
a minute from each server, all of them in one issue (fingerprint `database-outage`). A sign-in that fails for the same
reason belongs to it too. Apart from the two ids below, a report never holds
the error's message, the request body, the query string, cookies, headers or the host name, so look up the details in
the server's log.

**From a report to the log.** Every request has an id. A report about a request has it in the tag `request_id`, the
server's log has it as `requestId` on each line about that request, and the browser shows it in the answer's
`X-Request-ID` header. Search the log for the id to find all lines of one failure; the line `unexpected error` also names
the place in the code (`at`). When a phone sends the same change again after no answer came, it uses the same id, so
one id can have several requests. An error in the browser that no API call caused has no such tag; a read that got no
answer at all has none either. The settings (`/api/config`) and the sponsors may come from a cache: there the header can
show the id of an earlier request. `server crashed` holds the id only when it is sure which request it was.

**From the log or a report to Cloudflare.** A request that came through Cloudflare also has Cloudflare's Ray ID, as
`rayId` on the same log lines and as the tag `ray_id` in the server's report (PLT-006 item 6). Search for it in the
Cloudflare dashboard (the site's security events and analytics) to find Cloudflare's own record of the request, if it
kept one; leave out the dash and the place code at its end (`-VIE`), if it has one. It names nobody by itself, but in
our Cloudflare account it leads to the visitor's IP address, so do not paste it into an issue or a chat. A header that
does not look like a Ray ID is dropped and shows nowhere.

Every report carries the version that was running, as its **release** in Sentry: the full commit SHA of the deployed
image (PLT-006 item 3). Filter by it to see whether an error came with a deploy or went away after a rollback. A browser
learns the version from the server when the page loads, so an error reported around a deploy can carry the version before
or after. In development reports have no release.

Our server's answer of `500` is reported by the server only: the browser sends no report of its own and does not count
it (PLT-006 item 5). The browser still reports, as an `RpcError`, a `500` that did not come from our server (for example
from Cloudflare) and a good answer that the app cannot read: the server knows of neither.

Reports are limited, so that all servers and browsers together fit Sentry's free plan (5,000 errors a month). A count in
Sentry is therefore not how often something happened; the server's log has a line for every server failure.

- **Each browser** sends at most 3 reports in 24 hours, also after a reload, and each error once: the same class at the
  same place (failed API calls with a different status or code count apart). Errors from another site's script show as one issue, "Script error.", tagged `cross_origin`; it is
  sent once a day and is one of the 3. A browser that cannot store its count sends nothing.
- **Each server** sends at most 10 reports in an hour and 20 in 24 hours, crashes included. Of one kind (the same class,
  code and route, or for a crash the same place; all database outages are one kind) it sends at most 3 in an hour and 6 in 24 hours. The count is the file
  `tournaments-sentry-reports.json` in the container's temporary folder: it survives a restart, and a deploy starts it
  again.

An error inside Cloudflare's Turnstile script comes with its message and the file, an address that starts with
`/turnstile/v0/` and ends in `api.js`. The exception is Safari (every browser on an iPhone): an error thrown after that
script has loaded still shows there as "Script error.".

Three lines in the server's log are about the report limits:

| `msg` | What it means |
|---|---|
| `sentry reports held back` | `count` failures were not sent to Sentry since the last such line (at most one line an hour; a deploy forgets a number not yet written); look in the log for `unexpected error` and `server crashed` |
| `sentry report count was damaged, nothing is reported for a day` | the file could not be read and was replaced; a deploy starts a new count |
| `sentry report count cannot be written, nothing is reported` | the disk is full or the folder is not writable; reports start again when it can be written |

**Warnings in the app's log.** Some failures do not show as an error on any screen; each writes one line with a
`code` and no player data:

| `msg` | What it means |
|---|---|
| `turnstile check failed` | registration cannot check visitors (`turnstile_unreachable`, `turnstile_bad_status`, `turnstile_broken`, `turnstile_timeout` = no answer in 5 seconds: check Cloudflare and the secret key) |
| `turnstile is not configured` | the secret key is missing: every registration is refused |
| `turnstile refused a token` (information) | a visitor failed the check; only many of them mean trouble |
| `idempotency reply not saved` | with a `status` of 200 to 299 the change was made, but a repeat of the same request answers "in progress" for some minutes; with 400 or more nothing changed |
| `sponsor logo not stored`, `sponsor logo not removed`, `sponsor files not deleted`, `diploma files not deleted` | the file storage (R2) failed |
| `diploma analysis failed` | Google's analysis of an uploaded diploma failed (`code`: `timeout`, `http_429` = over the quota, …) |

`live listener reconnected` (information) says live updates are back after `live listener connection error`, and
`live hub open sockets` gives the number of connected screens once a minute.

**The server restarted by itself.** Look for the line `server crashed` in the app's log: it holds the error's class, its
code and the places in the code (`stack`), never the message or any player's data. With `SENTRY_DSN` set, Sentry has the
same error, marked `fatal`. Docker starts the server again by itself.

## What the server's log holds
One JSON line for every change (`POST`, `PUT`, `PATCH`, `DELETE`), every answer of `400` or more, every request that took
1 second or longer, and every opened link of a sign-in email, next to the lines about errors and connections. Refused
live connections are counted in the line `live hub refused sockets`, not listed one by one. A page, file or read that was
answered well and faster than that writes nothing: those are about 97 % of all requests, and would leave only the last
20 minutes in the log on event day. So a missing line for a page does not mean that the server was not reached;
`/health` tells that.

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

## Backups every 5 minutes (PLT-007 item 1)
Every 5 minutes one dump of the production database is taken, **encrypted on the VM** with age to the owner's public
key and uploaded to a **private EU bucket** outside DkIT (Cloudflare R2 with EU jurisdiction). One script does it,
`compose/cluster/backup/backup-cluster.sh`:
- **On the cluster** (mode `cluster`), `tournaments-backup.timer` runs it on all three nodes and exactly one uploads:
  the first streaming standby in the inventory's order (`BACKUP_NODE_ORDER`), or the leader if none streams; the others
  end silently (exit code 3). Ansible installs age, rclone, the units and the settings.
- **On a single node** (staging, or the production fallback), cron runs `compose/backup.sh <stack>` every 5 minutes
  (`compose/backup.crontab`), which calls the same script. age, rclone, `backup_rclone.conf` and the two `.env` lines
  are added by hand ([backup-and-monitoring.md](../runbooks/backup-and-monitoring.md), step 2).
- Each dump is `backups/periodic/<stack>-<UTC time>.dump` next to the `.env` (custom format, mode 600, checked with
  `pg_restore --list`); the newest `BACKUP_KEEP` are kept on the VM (default 288, 24 hours). In the bucket it is
  `<stack>/<UTC date>/<UTC time>.dump.age`; the bucket's lifecycle rule deletes it after 7 days. Only the encrypted
  file leaves the VM.
- The `.env` names the bucket and the key: `BACKUP_BUCKET` (`r2:<bucket>`) and `BACKUP_AGE_RECIPIENT` (`age1...`, the
  public key; the private key stays offline with the owner). The token, an Object Read & Write token scoped to that one
  bucket, is in `backup_rclone.conf` next to the `.env` (mode 600); the script only uploads with it.
- It never starts the database and skips its run while a deploy holds the deploy lock (the deploy takes its own
  backup; the cluster's deploy uploads one first).
- One log line per run (single node: `/srv/tournaments/backup.log`, at most 1 MB, with the lines before it in
  `backup.log.1`, PLT-005 item 4; cluster: `journalctl -u tournaments-backup.service`):
  `ok: ...` (exit code 0), `FAILED: ...` (exit code 1, nothing new kept) or `NOT UPLOADED: ...` (exit code 2, the dump
  is on the VM only; the next run tries again). No secret, key, bucket, host name or player data is printed.
- **When backups stop, the owner's phone is alerted** (PLT-007 item 3): each run that uploaded its dump calls
  `BACKUP_HEARTBEAT_URL`, an address at a monitoring service, which alerts after 15 minutes without a call. The call
  sends no data and never fails the run. Without the setting there is no alert. Set-up:
  [backup-and-monitoring.md](../runbooks/backup-and-monitoring.md), step 5.1.
- Every dump holds personal data. A player deleted on event day stays in the dumps taken before the deletion until
  they age out (24 hours on the VM, 7 days in the bucket); dumps taken afterwards hold no trace of them (PRV-004 item
  2). After the event-data removal (PRV-003), the dumps taken before it are deleted from the bucket and the VMs by hand
  ([backup-and-monitoring.md](../runbooks/backup-and-monitoring.md), step 7).
- Until 21 December 2026 the dumps were copied every 15 minutes to another cluster host with rsync; the bucket replaces
  that copy, and `BACKUP_REMOTE` is no longer read.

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
- The restore test (#252, and the failover drill's step 6). The restore steps are in
  [backup-and-monitoring.md](../runbooks/backup-and-monitoring.md) (step 6), with
  [development.md](../development.md#restore-a-dump-into-an-empty-database-plt-007-item-2) for a single node and
  [cluster.md](../runbooks/cluster.md) (section 7) for the cluster; until they have been tried, do not restore a dump
  on event day.
- The failover drill on the production cluster (PLT-015 item 3): [rehearsals.md](../runbooks/rehearsals.md), section 7.
- The external uptime monitor (PLT-005 item 2: #282).
- The runbook for the event day (#682). Backups and monitoring step by step:
  [backup-and-monitoring.md](../runbooks/backup-and-monitoring.md).
