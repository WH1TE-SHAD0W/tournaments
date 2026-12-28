# Runbook: backups and monitoring

For the owner. Serves #1352 (the 5-minute encrypted backup to the bucket, which replaced #91's backup host and #205's
15-minute copy), #252 (testing a restore) and #282 (the uptime monitor). Requirements: PLT-005 items 2 and 4 and PLT-007 items 1
and 2 (`docs/specs/platform.md`), PRV-006 item 2 (`docs/specs/privacy.md`). Nothing is marked delivered by this page.

Read first: [server-setup.md](server-setup.md) (placeholders, the `dc` helper, the deploy user in the `docker` group) and
[deploy-and-rollback.md](deploy-and-rollback.md) (the stack must be deployed and healthy). What the backup does and why
is in [platform-operations.md](../guide/platform-operations.md#backups-every-5-minutes-plt-007-item-1). The production
cluster's own steps (its bucket, age key, the timer Ansible installs, restoring into the cluster) are in
[cluster.md](cluster.md); this page covers the single-node stacks (staging, and the production fallback
`compose/production.yml`), checking the bucket, the restore test and the clean-up after the event.

**What was tried.** Rewritten from `main` on 21 December 2026. `compose/backup.sh` and
`compose/cluster/backup/backup-cluster.sh` were run by their tests against a local Postgres 16 with stand-ins for
Docker, age and rclone (`apps/server/src/lib/backup-script.test.ts`); `compose/restore.sh` by
`restore-script.test.ts`. **Nothing on this page was tried on a VM, the bucket, staging, production, Cloudflare or a
monitoring service.** Every step is *not tried yet*.

Every dump holds personal data, minors' included. Only the encrypted file leaves a VM. Never paste a dump, a log line
with a name, `backup_rclone.conf` or an `.env` value into an issue, a chat or a monitoring service.

## Placeholders
| Placeholder | Meaning |
|---|---|
| `<stack>` | `staging` or `production`. |
| `<deploy-user>` | The Linux user that runs Docker on the stack's VM ([server-setup.md](server-setup.md)). |
| `<bucket>` | The private EU bucket's name ([cluster.md, 2.4](cluster.md#24-the-backup-bucket-plt-007-prv-006-item-2)). |
| `<age-public-key>` | The owner's age public key, `age1...` ([cluster.md, 2.5](cluster.md#25-the-age-key-pair)). |
| `<offline-key>` | The file with the age **private** key, kept offline, never on a VM. |
| `<rclone-conf>` | `backup_rclone.conf` on your machine, next to `prod.env` (`init-prod-env.sh` writes it), mode 600. |
| `<prod-env>` | `prod.env` of the production cluster on your machine ([cluster.md, 3.1](cluster.md#31-prodenv)). |
| `<event-host>` | The stack's public address (`APP_ORIGIN` without `https://`). |

## How it works, in one paragraph
Every 5 minutes a dump is taken (`pg_dump`, custom format), checked with `pg_restore --list`, kept on the VM in
`backups/periodic/<stack>-<UTC time>.dump` (the newest 288, 24 hours), encrypted on the VM with age to
`<age-public-key>` and uploaded with rclone to `<bucket>` as `<stack>/<UTC date>/<UTC time>.dump.age`. The VMs hold
only the public key and a token scoped to that one bucket; the bucket's lifecycle rule deletes dumps after 7 days. On
the **cluster**, `tournaments-backup.timer` runs it on all three nodes and only one uploads: the first streaming standby
in the inventory's order, or the leader if none streams. On a **single node**, cron runs `compose/backup.sh <stack>`
from `compose/backup.crontab`.

## Order
```
22 Dec      1. The bucket, its token and the age key           once, for every stack (cluster.md, 2.4 and 2.5)
            2. Connect a single-node VM to the bucket, one run  staging; the production fallback VM if it is used
            3. Turn the 5-minute dumps on                       staging now; the cluster by cluster.yml
            4. Check that a fresh dump arrived                  after each change, and every hour during the event
            5. The uptime monitor and its phone alert (#282)
24 Dec      6. Test a restore (#252)                            the drill's step 6 on the cluster (rehearsals.md, 7.7)
28 Dec         and again at the rehearsal                       staging
after       7. After the event: turn off, clean up              every stack, the bucket
```

---

## 1. The bucket, its token and the age key
*Not tried yet.* Once, for every stack: [cluster.md, 2.4](cluster.md#24-the-backup-bucket-plt-007-prv-006-item-2) (a
private R2 bucket with EU jurisdiction, a 7-day lifecycle rule, an Object Read & Write token scoped to that bucket) and
[2.5](cluster.md#25-the-age-key-pair) (`age-keygen -o <offline-key>`). Staging and production share the bucket; their
dumps are under `staging/` and `production/`.

On your machine, `compose/cluster/init-prod-env.sh` writes `<rclone-conf>` next to `prod.env`. Without a cluster,
write it yourself in an editor (mode 600), with the token's key id and secret and the bucket's EU endpoint in place of
the placeholders:

```
[r2]
type = s3
provider = Cloudflare
access_key_id = <key id>
secret_access_key = <secret>
endpoint = https://<account>.eu.r2.cloudflarestorage.com
acl = private
no_check_bucket = true
```

Check it from your machine: `rclone --config <rclone-conf> lsf r2:<bucket>` prints nothing (an empty bucket) or the
stack folders, with no error.

## 2. Connect a single-node VM to the bucket and try one run
*Not tried yet.* On the staging VM (and on the production fallback VM, only if it is used: cluster.md, section 10).
The cluster nodes are set up by Ansible; skip this step for them.

**2.1 age and rclone** on the VM, with sudo:

```sh
sudo apt-get install -y age rclone
age --version && rclone version | head -n 1
```

**2.2 The bucket's token.** From your machine, copy `<rclone-conf>` next to the `.env`, owned by the deploy user, mode
600:

```sh
scp <rclone-conf> <ssh-user>@<vm-address>:/tmp/backup_rclone.conf
ssh -t <ssh-user>@<vm-address> 'sudo install -m 600 -o <deploy-user> -g <deploy-user> /tmp/backup_rclone.conf /srv/tournaments/backup_rclone.conf && rm -f /tmp/backup_rclone.conf'
```

**2.3 Tell the script where to upload.** As `<deploy-user>` on the VM, add two lines to the `.env` without printing it:

```sh
printf "BACKUP_AGE_RECIPIENT='%s'\nBACKUP_BUCKET='r2:%s'\n" '<age-public-key>' '<bucket>' >> /srv/tournaments/.env
grep -c '^BACKUP_AGE_RECIPIENT=\|^BACKUP_BUCKET=' /srv/tournaments/.env
stat -c '%a' /srv/tournaments/.env
```

You see `2` and `600`. More than `2` means a line is there twice: open the `.env` in an editor and keep one of each. An
old `BACKUP_REMOTE` line (the backup host of before 21 December) is no longer read; remove it in the editor.
`BACKUP_KEEP` (default 288, 24 hours) stays unset unless the owner decides otherwise.

**2.4 One run by hand:**

```sh
sh /srv/tournaments/repo/compose/backup.sh <stack> --env-file /srv/tournaments/.env; echo "exit code $?"
```

You should see `... backup: ok: <stack>-<UTC time>.dump (<n> bytes), 1 kept, uploaded encrypted as
<stack>/<UTC date>/<UTC time>.dump.age` and `exit code 0`.

| What you see | What it means and what to do |
|---|---|
| `FAILED: ...` and `exit code 1` | Nothing new was kept. The message names the cause: the `.env` mode or stack, or `the database of <stack> is not running`. Fix it and run again. |
| `NOT UPLOADED: ... but <reason>. The next run tries again.` and `exit code 2` | The dump is on the VM only. The reason: `age is not installed` or `rclone is not installed` (2.1); `BACKUP_AGE_RECIPIENT ...` or `BACKUP_BUCKET ...` (2.3); `the rclone config was not found or is empty`, `must have mode 600` or `must belong to the user who runs this script` (2.2); `the upload to the bucket failed (rclone exit code N)`: the token, its bucket scope or the endpoint (step 1). |
| `skipped: a deploy of <stack> is running` | A deploy or restore holds the lock. Run it again after it ends. |
| `the stack must be staging or production` | The first word after `backup.sh`. |

## 3. Turn the 5-minute dumps on
*Not tried yet.*

**The cluster:** `cluster.yml` (cluster.md, section 4) installs, enables and starts `tournaments-backup.timer` on each
node. Nothing to do here; `cluster-status.yml` warns when a node's timer is not active.

**A single node**, as `<deploy-user>` on the VM. On the **production** fallback:

```sh
(crontab -l 2>/dev/null | grep -v 'compose/backup.sh'; grep -v '^#' /srv/tournaments/repo/compose/backup.crontab) | crontab -
crontab -l | grep backup.sh
```

On **staging**, the same line with the stack's name changed:

```sh
(crontab -l 2>/dev/null | grep -v 'compose/backup.sh'; grep -v '^#' /srv/tournaments/repo/compose/backup.crontab | sed 's/backup.sh production/backup.sh staging/') | crontab -
crontab -l | grep backup.sh
```

You see one line starting `*/5 * * * * /bin/sh /srv/tournaments/repo/compose/backup.sh <stack>`. Running the command
again replaces the line (also an old `*/15` one); it never adds a second one.

- `crontab: command not found`: `sudo apt-get install -y cron`, then again.
- A clone at a deployed SHA whose `compose/backup.crontab` still says `*/15`: deploy a newer SHA first.

## 4. Check that a fresh dump arrived
*Not tried yet.* Wait 6 minutes after step 3, then on the VM.

**A single node:**

```sh
tail -n 3 /srv/tournaments/backup.log
```

The log keeps itself small (PLT-005 item 4): once `backup.log` nears 1 MB (900 kB), the next run moves its lines to
`backup.log.1`, replacing the older ones there, and starts `backup.log` again. So there are never more than these two
files, of 1 MB at most each; an `ok` line you miss just after that is at the end of `backup.log.1`.

**A VM that already runs** needs nothing by hand: the crontab line stays as it is, and the first run after a deploy
that has this change (#1583) shortens a log that is already too long. Until then the old log keeps growing. To check:
`ls -l /srv/tournaments/backup.log*` shows at most two files, none over 1000000 bytes.
After going back to a SHA from before #1583 the log grows again, until a newer SHA is deployed.

**The cluster**, on any node (only the node that backs up logs lines; the others end silently):

```sh
sudo journalctl -u tournaments-backup.service -n 20 --no-pager | grep 'backup:'
```

The last line is `... backup: ok: <stack>-<UTC time>.dump (...), <n> kept, uploaded encrypted as ...`, less than 6
minutes old (the times are UTC). Then in the bucket, from your machine:

```sh
rclone --config <rclone-conf> lsf r2:<bucket>/<stack>/<UTC date>/ | tail -n 3
```

You see the newest objects, `<UTC time>.dump.age`, the newest one named in the log.

| What you see | What to do |
|---|---|
| No `backup.log` at all (single node) | Cron does not run the job: check step 3 (`crontab -l`), and `systemctl status cron`. |
| No `ok` line on any cluster node | `cluster-status.yml`: is the backup timer active? `systemctl --failed` on each node shows a failed `tournaments-backup.service`; its journal says why. |
| The last line is `FAILED` or `NOT UPLOADED` | As in the table of step 2.4. Each run writes one line, so the next run shows whether the fix worked. |
| `FAILED: another backup of <stack> is running (process N)` on every run | One run hangs and holds the lock (an old lock of a finished run is cleared by itself). See what it waits for: `ps -o pid,etime,args -p N`, usually a stuck upload. Stop it with `kill N`; the next run starts clean. On the cluster the unit stops a run after 240 s by itself. |
| The last line is old | Single node: cron stopped (`crontab -l`, `systemctl status cron`). Cluster: the timer (`systemctl list-timers tournaments-backup.timer`). |
| `ok` in the log but nothing new in the bucket | You are looking at the wrong date (UTC) or stack folder. |

During the event, look once an hour, with `cluster-status.yml` (cluster.md, section 11).

## 5. The uptime monitor and its phone alert (#282)
*Not tried yet.* Use an uptime-monitoring service outside DkIT with a phone app or text alerts, on an account the owner
holds. Its name, account and alert contacts stay out of the repository. Create two HTTP checks per stack:

| Check | Address | Every | Alert when |
|---|---|---|---|
| The site | `https://<event-host>/` | 1 minute (or the shortest the plan allows) | not `200` twice in a row |
| Health | `https://<event-host>/health` | 1 minute | not `200` twice in a row (it answers `503` when the database, the migrations or the live connection is down) |

Send the alerts to the owner's phone (the service's app with notifications allowed, or a text message). Use no
keyword or body check: `/health` holds no personal data, but the page itself has player names.

**Try the alert without touching the site:** add a third, temporary check of
`https://<event-host>/assets/health-check-test.js`. That file does not exist, so the app answers `404` (any other
unknown address answers `200` with the app's page, so do not use one). Within a few minutes the phone should get an alert. Then delete
that check and make sure the two real ones show "up".

- No alert on the phone: check the service's notification settings and the phone's (the app may not send
  notifications, or do-not-disturb blocks them). Try again with the test check.
- A real check shows "down" while the site works in your browser: compare the address with `APP_ORIGIN`, and check
  that Cloudflare does not challenge the monitor (a `403` or `503` from Cloudflare instead of the app). See
  [server-setup.md](server-setup.md) for the edge rules.

### 5.1 The backup alert (PLT-007 item 3)
*Not tried yet.* Each backup that reached the bucket calls one address at the monitoring service. When the calls stop, the
service alerts your phone. Do this once per stack, after step 4 shows good backups.

1. The stack must run a version that has this call. On the VM (on the cluster, on every node) this must **not** print `0`:

   ```bash
   sudo grep -c BACKUP_HEARTBEAT_URL /srv/tournaments/repo/compose/cluster/backup/backup-cluster.sh
   ```

   `0`: deploy a newer version first (the cluster: [cluster.md, 5.2](cluster.md#52-deploy-plt-008-item-3)).
2. In the monitoring service, create a **heartbeat** check (also called a *cron* or *push* monitor) for the stack, with a
   call expected every 5 minutes and an alert after **15 minutes** without one, to your phone. It gives you an `https`
   address. Use it exactly as given: an address that redirects to another one does not count. **Treat the address as a
   password:** whoever has it can make missing backups look good.
3. Put the address into the settings as one line, with the quotes:

   ```
   BACKUP_HEARTBEAT_URL='<the address>'
   ```

   - **A single node:** as `<deploy-user>` on its VM, open `/srv/tournaments/.env` in an editor (`nano`), add the line at
     the end and save.
   - **The cluster:** add the line to `<prod-env>` on your machine, never to a node's `.env`, which Ansible writes. Then
     run `cluster.yml` again ([cluster.md, section 4](cluster.md#4-create-the-cluster-plt-015-item-8)); it copies the
     setting to every node and leaves the running containers as they are. Not during play.

   Check it on the VM (on the cluster, on every node), without showing the address:

   ```bash
   sudo grep -c '^BACKUP_HEARTBEAT_URL=' /srv/tournaments/.env
   sudo grep -c "^BACKUP_HEARTBEAT_URL='https://" /srv/tournaments/.env
   sudo stat -c '%a' /srv/tournaments/.env
   ```

   You see `1`, `1` and `600`. `0`: the line is missing, has no quotes or stands behind another setting on the same
   line. More than `1`: keep only the line with the address.
4. Wait 6 minutes. The check shows "up", and the backup's log (step 4) has its `ok` line with no `heartbeat not sent`
   line after it. A check that was never called may never alert, so do not skip this.
5. **Try the alert on staging:** turn the dumps off with the command of step 7, point 3, and leave the check on. Within
   about 20 minutes the phone gets an alert. Turn the dumps on again (step 3); after the next backup the alert clears.

| What you see in the backup's log | What to do |
|---|---|
| `ok`, no `heartbeat` line, and the check never shows "up" | The setting is missing or the version is too old: points 1 and 3. |
| `heartbeat not sent: BACKUP_HEARTBEAT_URL must be an https address` | Correct the line (point 3). |
| `heartbeat not sent: curl is not installed` | `sudo apt-get install -y curl`. |
| `heartbeat not sent: the monitor did not accept the call (curl exit code N, HTTP status S)` | The backup itself is good. Exit code `22`, or `0` with a status that starts with 3: the address is deleted, mistyped or redirects. `6`, `7` or `28`: the service or the network is away; the next run calls again. |

An alert means that no backup reached the bucket for 15 minutes: go to step 4. During a deploy no backup runs, so a deploy
longer than 15 minutes also alerts.

## 6. Test a restore (#252, PLT-007 item 2)
A platform admin can also restore a decrypted dump of at most 50 MB in the console, on **Systém**, without the server
([admin-system.md](../guide/admin-system.md), ADM-023). It replaces the live database, so it is not a test.

*Not tried yet.* A restore needs the dump unencrypted. Take it from the VM's own folder when the VM is fine, or from the
bucket when it is not:

**6.1 From the bucket, on your machine.**

```bash
C=<rclone-conf>
rclone --config "$C" lsf r2:<bucket>/<stack>/ | tail -n 2
rclone --config "$C" lsf r2:<bucket>/<stack>/<UTC date>/ | tail -n 6
umask 077 && mkdir -p ~/restore
rclone --config "$C" copyto r2:<bucket>/<stack>/<UTC date>/<UTC time>.dump.age ~/restore/<UTC time>.dump.age
age -d -i <offline-key> -o ~/restore/<stack>-<yyyymmdd>T<UTC time>.dump ~/restore/<UTC time>.dump.age
pg_restore --list ~/restore/<stack>-<yyyymmdd>T<UTC time>.dump > /dev/null && echo readable
```

The first list shows the dates, the second the newest objects of that day (`HHMMSSZ`, UTC; Slovakia is UTC+1 in
December). `<yyyymmdd>` is `<UTC date>` without dashes, so the file is named `<stack>-20261228T153000Z.dump`, the form
`compose/restore.sh` expects. You see `readable`. `no identity matched any of the recipients`: a different key.
Delete `~/restore` when you are done: it holds personal data.

**6.2 Restore it.**
- **A single node:** copy the file to `/srv/tournaments/backups/periodic/` on the VM (mode 600, owned by
  `<deploy-user>`), then follow [Restore a dump into an empty database](../development.md#restore-a-dump-into-an-empty-database-plt-007-item-2):
  its step 2 restores into a separate check database and does not touch the site.
- **The cluster:** the drill's step 6 ([rehearsals.md, 7.7](rehearsals.md#77-step-6-restore-the-newest-bucket-dump-into-an-empty-database))
  restores into a separate check database; for real, [cluster.md, section 7](cluster.md#7-restore-from-the-bucket-plt-007-item-2).

Record, outside the repository or in #252 without personal data:

| Record | Example |
|---|---|
| Date and stack | 24 Dec, production cluster (drill); 28 Dec, staging |
| The dump's time and size (from `rclone lsf` or `ls -l`, not its content) | `20261228T153000Z`, 412 KB |
| Where it came from | the bucket (6.1), or the VM's `backups/periodic/` |
| `exit code` of the restore and the `real` time | `0`, 0m2.1s |
| The three counts (players, matches, migrations) | 64 / 96 / 23 |
| Were the counts what you expected? Anything different from the page | "the counts matched the admin's player list" |

If the restore fails, note the step and the message line only (no names), and open an issue.

## 7. After the event: turn off and clean up
*Not tried yet.* Once every division is final and the admin has removed age, sex, phone and email (PRV-003, the
Export screen), do this for **every stack** that ran (the cluster or the production fallback, and staging). Deleting
the dumps taken before that removal from the bucket and the VMs is PRV-006 item 2; its own build issue is still open,
so these are the steps by hand.

1. Wait for one more `ok` line (step 4), so a dump taken after the removal exists.
2. Keep that one: copy it from the bucket to your offline storage (6.1, without decrypting). It keeps the names and
   results for the tournament's history; it holds no age, sex, phone or email, but it is still personal data. The
   lifecycle rule would delete it from the bucket within 7 days.
3. First delete the backup check at the monitoring service (5.1), or it alerts. Then turn the job off. **Cluster**, on each node: `sudo systemctl disable --now tournaments-backup.timer`; then
   `systemctl is-active tournaments-backup.timer` prints `inactive`. **Single node**, as `<deploy-user>`:
   `crontab -l | grep -v 'compose/backup.sh' | crontab -`; then `crontab -l | grep -c backup.sh` prints `0`.
4. Delete the dumps in the bucket, from your machine (all of that stack's objects; the one of step 2 is offline now):

   ```bash
   rclone --config <rclone-conf> lsf -R --files-only r2:<bucket>/<stack>/ | wc -l
   rclone --config <rclone-conf> delete r2:<bucket>/<stack>/
   rclone --config <rclone-conf> lsf -R --files-only r2:<bucket>/<stack>/ | wc -l
   ```

   The first count is the number of dumps, the last `0`.
5. Delete the periodic dumps on the VMs, on **every** cluster node (the node that backs up can change, so each may hold
   some) or on the single VM, as `<deploy-user>`:

   ```sh
   cd /srv/tournaments/backups/periodic && ls -1 <stack>-*.dump | xargs -r rm -f --
   ls -l /srv/tournaments/backups/periodic
   ```

6. Single node only: delete **all** the dumps `deploy.sh` took (`/srv/tournaments/backups/`, the newest 10), once no
   rollback is needed any more: they were all taken before the removal.

   ```sh
   cd /srv/tournaments/backups && ls -1 <stack>-*.dump | xargs -r rm -f --
   ls -l /srv/tournaments/backups
   ```

7. Pause or delete the uptime checks.
8. Revoke the bucket's token (R2, **Manage API tokens**) once no stack backs up any more, and delete
   `backup_rclone.conf` on the VMs. Keep `<offline-key>` with the offline dump of step 2.

A "delete this player" after this point does not reach the offline dump. Take a new one by hand (step 2.4 on a single
node, after turning the token back on if step 8 removed it; on the cluster `sh /srv/tournaments/repo/compose/cluster/backup/backup-cluster.sh cluster --env-file /srv/tournaments/.env --project tournaments-cluster`
on the node that backs up, as the deploy user), keep it offline instead of the old one, and delete the old one and the new upload from the
bucket. The new dump holds no trace of the deleted player (PRV-004 item 2).

How long the dumps are kept (288 on the VM, 7 days in the bucket, the PLT-007 Default) is settled. This clean-up after
the event follows the defaults proposed to the owner; if the owner decides otherwise, this section changes.
