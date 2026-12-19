# Runbook: backups and monitoring

For the owner. Serves #91 (the backup host), #205 (dumps every 15 minutes), #252 (testing a restore) and #282 (the
uptime monitor). Requirements: PLT-005 item 2 and PLT-007 items 1 and 2 (`docs/specs/platform.md`). Nothing is marked
delivered by this page.

Read first: [server-setup.md](server-setup.md) (placeholders, the `dc` helper, the deploy user in the `docker` group) and
[deploy-and-rollback.md](deploy-and-rollback.md) (the stack must be deployed and healthy). What the backup script does
and why is in [platform-operations.md](../guide/platform-operations.md#backups-every-15-minutes-plt-007-item-1). The
restore steps are in [development.md](../development.md#restore-a-dump-into-an-empty-database-plt-007-item-2); this page
does not repeat them. Those steps come with #228 (PR #1175): until it is merged, the two links to them lead to the top
of that page.

**What was tried.** Written from `main` on 19 December 2026. `compose/backup.sh` and `compose/restore.sh` were run by
their tests against a local Postgres 16 with a stand-in for Docker and SSH (`apps/server/src/lib/backup-script.test.ts`,
`restore-script.test.ts`); the check-restore commands were run against a local Postgres; the staging cron line (the
`sed` of step 3) and the clean-up of step 7 were run on a local folder of empty files. **Nothing on this page was
tried on a VM, the backup host, staging, production, Cloudflare or a monitoring service.** Every step is *not tried
yet*.

Every dump holds personal data, minors' included. Never paste a dump, a log line with a name or an `.env` value into an
issue, a chat or a monitoring service.

## Placeholders
| Placeholder | Meaning |
|---|---|
| `<stack>` | `staging` or `production`. |
| `<deploy-user>` | The Linux user that runs Docker on the stack's VM ([server-setup.md](server-setup.md)). |
| `<backup-host>` | Another host of the cluster that receives the dumps (#91). Its name stays out of the repository. |
| `<backup-user>` | The account on `<backup-host>` that receives them. It needs no sudo. |
| `<backup-folder>` | An absolute folder on `<backup-host>`, for example `/srv/tournament-backups`. |
| `<event-host>` | The stack's public address (`APP_ORIGIN` without `https://`). |

## Order
```
24–25 Dec   1. Prepare the backup host (#91)            once, for both stacks
            2. Connect each VM to it, try one run       staging first, then production
            3. Turn the 15-minute dumps on              staging now; production on the morning of 29 Dec
            4. Check that a fresh dump arrived          after each change, and during the event
            5. The uptime monitor and its phone alert (#282)
28 Dec      6. Test a restore at the rehearsal (#252)
after       7. After the event: turn off, clean up      both stacks
```

---

## 1. Prepare the backup host (#91)
*Not tried yet.* On `<backup-host>`, with sudo:

```sh
sudo apt-get install -y rsync
sudo adduser --disabled-password --gecos '' <backup-user>
sudo install -d -m 700 -o <backup-user> -g <backup-user> <backup-folder>
sudo install -d -m 700 -o <backup-user> -g <backup-user> /home/<backup-user>/.ssh
ls -ld <backup-folder>
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

You should see `drwx------ ... <backup-user> <backup-user> ... <backup-folder>` and one line
`256 SHA256:<fingerprint> ... (ED25519)`. Write that fingerprint down (outside the repository): step 2 checks it.

- `adduser: The user ... already exists`: fine, go on. A warning that `--gecos` is deprecated is harmless.
- No `ssh_host_ed25519_key.pub`: list the keys with `ls /etc/ssh/ssh_host_*_key.pub` and use the ed25519 one. If there
  is none, stop and ask whoever runs the host.

## 2. Connect a VM to the backup host and try one run
*Not tried yet.* Do this on the staging VM first, then on the production VM, as `<deploy-user>`.

**2.1 A key for the copy.** It is only for the dumps, never your own key:

```sh
ssh-keygen -t ed25519 -N '' -C 'tournaments-<stack>-backup' -f /srv/tournaments/backup_ed25519
chmod 600 /srv/tournaments/backup_ed25519
cat /srv/tournaments/backup_ed25519.pub
```

You see one line starting `ssh-ed25519`. That public line goes on the backup host, in
`/home/<backup-user>/.ssh/authorized_keys` (one line per VM), with `restrict ` in front of it (no shell features such as
forwarding; rsync and the `ls` checks still work), mode 600 and owned by `<backup-user>`:

```sh
# on <backup-host>, with sudo; paste the line in place of <public key line>
echo 'restrict <public key line>' | sudo tee -a /home/<backup-user>/.ssh/authorized_keys
sudo chown <backup-user>: /home/<backup-user>/.ssh/authorized_keys
sudo chmod 600 /home/<backup-user>/.ssh/authorized_keys
```

**2.2 Pin the backup host's key.** Back on the VM:

```sh
ssh-keyscan -t ed25519 <backup-host> > /srv/tournaments/backup_known_hosts
chmod 644 /srv/tournaments/backup_known_hosts
ssh-keygen -lf /srv/tournaments/backup_known_hosts
```

Use exactly the name or address you will put after the `@` in `BACKUP_REMOTE` (step 2.4): the file pins the key under
that name, and another spelling fails with `Host key verification failed`. The fingerprint must be the one from step 1.
**If it differs, stop**: you reached another machine. Delete the file and ask whoever runs the network. If the file is
empty, `ssh-keyscan` could not reach the host: see the last row of the table in step 2.3.

**2.3 Try the connection:**

```sh
ssh -i /srv/tournaments/backup_ed25519 -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/srv/tournaments/backup_known_hosts <backup-user>@<backup-host> ls -ld <backup-folder>
```

You see the same `drwx------` line as in step 1, without being asked for a password.

| What you see | What to do |
|---|---|
| `Permission denied (publickey)` | The public line is not in `authorized_keys`, or that file or `.ssh` has the wrong owner or mode (step 2.1). |
| `Host key verification failed` | `backup_known_hosts` is empty or holds another key: redo step 2.2. Never turn host-key checking off. |
| `Connection timed out` or `No route to host` | The VM cannot reach `<backup-host>`: the cluster's network, not this app. |

**2.4 Tell the script where to copy.** Add one line to the `.env` without printing it:

```sh
printf "BACKUP_REMOTE='%s'\n" '<backup-user>@<backup-host>:<backup-folder>' >> /srv/tournaments/.env
grep -c '^BACKUP_REMOTE=' /srv/tournaments/.env
stat -c '%a' /srv/tournaments/.env
```

You see `1` and `600`. A `2` means the line is there twice: open the `.env` in an editor and keep one. `BACKUP_KEEP`
(default 96, 24 hours) stays unset unless the owner decides otherwise.

**2.5 One run by hand:**

```sh
sh /srv/tournaments/repo/compose/backup.sh <stack> --env-file /srv/tournaments/.env; echo "exit code $?"
```

You should see `... backup: ok: <stack>-<UTC time>.dump (<n> bytes), 1 kept, copied to the backup host` and
`exit code 0`.

| What you see | What it means and what to do |
|---|---|
| `FAILED: ...` and `exit code 1` | Nothing new was kept. The message names the cause: the `.env` mode or stack, `BACKUP_REMOTE`, the key or pinned key, or `the database of <stack> is not running`. Fix it and run again. |
| `NOT COPIED: ... rsync to the backup host failed (exit code N)` and `exit code 2` | The dump is on the VM only. `255` is SSH: redo step 2.3. `23` or `12` often means `<backup-folder>` is missing or not writable by `<backup-user>` (step 1), or rsync is missing on the backup host. |
| `skipped: a deploy of <stack> is running` | A deploy or restore holds the lock. Run it again after it ends. |
| `rsync is not installed` | `sudo apt-get install -y rsync` on the VM. |

## 3. Turn the 15-minute dumps on
*Not tried yet.* As `<deploy-user>` on the VM. On **production**:

```sh
(crontab -l 2>/dev/null | grep -v 'compose/backup.sh'; grep -v '^#' /srv/tournaments/repo/compose/backup.crontab) | crontab -
crontab -l | grep backup.sh
```

On **staging**, the same line with the stack's name changed:

```sh
(crontab -l 2>/dev/null | grep -v 'compose/backup.sh'; grep -v '^#' /srv/tournaments/repo/compose/backup.crontab | sed 's/backup.sh production/backup.sh staging/') | crontab -
crontab -l | grep backup.sh
```

You see one line starting `*/15 * * * * /bin/sh /srv/tournaments/repo/compose/backup.sh <stack>`. Running the command
again replaces the line; it never adds a second one.

- `crontab: command not found`: `sudo apt-get install -y cron`, then again.
- Production: turn it on on the morning of 29 December (PLT-007: "on event day"), or earlier if the owner wants
  registrations covered. A clone at a deployed SHA without `compose/backup.crontab` cannot do this: deploy a SHA that has
  it first.

## 4. Check that a fresh dump arrived
*Not tried yet.* After step 3, wait until the next quarter hour plus a minute, then on the VM:

```sh
tail -n 3 /srv/tournaments/backup.log
```

The last line is `... backup: ok: <stack>-<UTC time>.dump (...), <n> kept, copied to the backup host`, with a time less
than 16 minutes ago (the log is in UTC). Then on the backup host:

```sh
sudo -u <backup-user> find <backup-folder> -name '<stack>-*.dump' -mmin -20 | wc -l
sudo -u <backup-user> ls -lt <backup-folder> | head -n 3
```

You see `1` or more, and the newest file is the one named in the log, `-rw-------`.

| What you see | What to do |
|---|---|
| No `backup.log` at all | Cron does not run the job: check step 3 (`crontab -l`). Is the cron service running? `systemctl status cron`. |
| The last line is `FAILED` or `NOT COPIED` | As in the table of step 2.5. Each run writes one line, so the next run shows whether the fix worked. |
| `FAILED: another backup of <stack> is running (process N)` on every run | One run hangs and holds the lock (an old lock of a finished run is cleared by itself). See what it waits for: `ps -o pid,etime,args -p N`, usually the copy to an unreachable backup host. Stop it with `kill N`; the next run starts clean. |
| The last line is old | Cron itself stopped: `crontab -l`, `systemctl status cron`. |
| `0` on the backup host but `ok` in the log | You are looking at the wrong folder or stack: compare with `BACKUP_REMOTE`. |

During the event, look at the log once an hour, or after anything unusual.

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

## 6. Test a restore at the rehearsal (#252)
*Not tried yet.* On 28 December, follow
[Restore a dump into an empty database](../development.md#restore-a-dump-into-an-empty-database-plt-007-item-2): its
opening lines (the `dc` helper with the healthy `<sha>`), step 1 (pick the newest rehearsal dump and set `F`) and
step 2 (check it). Step 2 restores into a separate check database and does not touch the site. Record, outside the
repository or in #252 without personal data:

| Record | Example |
|---|---|
| Date and stack | 28 Dec, staging |
| The dump's time and size (from `ls -l`, not its content) | `20261228T153000Z`, 412 KB |
| Where it came from | the VM, or copied back from the backup host (step 1 of the restore steps) |
| `exit code` of the restore and the `real` time | `0`, 0m2.1s |
| The three counts (players, matches, migrations) | 74 / 180 / 23 |
| Were the counts what you expected? Anything different from the page | "the counts matched the admin's player list" |

If the restore fails, note the step and the message line only (no names), and open an issue.

## 7. After the event: turn off and clean up
*Not tried yet.* Once every division is final and the admin has removed age, sex, phone and email (PRV-003, the
Export screen), do this for **both stacks**, production and staging:

1. Wait for one more `ok` line in `backup.log` (step 4), so a dump taken after the removal exists on both hosts.
2. Turn the job off on the VM: `crontab -l | grep -v 'compose/backup.sh' | crontab -`. Then `crontab -l | grep -c
   backup.sh` prints `0`.
3. Delete the periodic dumps on both hosts **except the newest one**, the one taken after the removal: it keeps the
   names and results for the tournament's history. It holds no age, sex, phone or email, but it is still personal data
   (names, referee names, admin sessions with addresses): keep it private. On the VM:

   ```sh
   cd /srv/tournaments/backups/periodic && ls -1 <stack>-*.dump | sort | head -n -1 | xargs -r rm -f --
   ls -l /srv/tournaments/backups/periodic
   ```

   On the backup host:

   ```sh
   sudo -u <backup-user> sh -c 'cd <backup-folder> && ls -1 <stack>-*.dump | sort | head -n -1 | xargs -r rm -f --'
   sudo -u <backup-user> ls -l <backup-folder>
   ```

   You see one `<stack>-...dump` left in each folder (and the other stack's, until you do it for that stack).
4. Delete **all** the dumps `deploy.sh` took (`/srv/tournaments/backups/`, the newest 10), once no rollback is needed
   any more: they were all taken before the removal and still hold age, sex, phone and email.

   ```sh
   cd /srv/tournaments/backups && ls -1 <stack>-*.dump | xargs -r rm -f --
   ls -l /srv/tournaments/backups
   ```

   Only the `periodic` folder is left.
5. Pause or delete the uptime checks.
6. On the backup host, remove the VM's line from `/home/<backup-user>/.ssh/authorized_keys`. On the VM you may then
   delete `backup_ed25519`, `backup_ed25519.pub` and `backup_known_hosts`, and the `BACKUP_REMOTE` line from the `.env`
   (in an editor).

A "delete this player" after this point does not reach the kept dump. Take a new one by hand (step 2.5, after putting
the key and `BACKUP_REMOTE` back if step 6 removed them), then delete the old one on **both** hosts: the copy keeps the
backup host's older dumps when the VM holds fewer than `BACKUP_KEEP`, so it does not delete it there.

```sh
ls -lt /srv/tournaments/backups/periodic                                  # the new one is first
rm -f -- /srv/tournaments/backups/periodic/<stack>-<old UTC time>.dump
sudo -u <backup-user> rm -f -- <backup-folder>/<stack>-<old UTC time>.dump    # on the backup host
```

The new dump holds no trace of the deleted player (PRV-004 item 2).

How long the dumps are kept (96, the PLT-007 Default of #205) is settled. This clean-up after the event and the handling
of dumps taken before a deletion follow the defaults proposed to the owner and wait for the owner's answer; if the owner
decides otherwise, this section changes.
