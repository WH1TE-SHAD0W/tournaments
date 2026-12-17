# Runbook: deploy, check, promote and roll back

For the owner. Serves #227 (first deploy to staging), #251 (the two admin accounts), #250 (promote to
production), and #679. Requirements: ADM-001 item 3 (`docs/specs/admin.md`) and PLT-008 item 3
(`docs/specs/platform.md`). Nothing is marked delivered by this page.

**Read `server-setup.md` first.** It covers the DNS, the two VMs, the tunnels, the mail box, Turnstile,
Sentry and the `.env` file. This page links to those steps and does not repeat them. Placeholders
(`<staging-host>`, `<full-commit-sha>` and so on) are explained in
[server-setup.md, Placeholders](server-setup.md#placeholders).

**State of this page:** written from `main` on 17 December 2026. Nobody has run these steps yet. Every
step is **not tried yet**. Treat the page as a draft until the first real deploy.

---

## Checklist

### Before

- [ ] The VM steps in [server-setup.md](server-setup.md#order-of-the-steps) are done for this stack
      (steps 1 to 7), including the `.env` (step 7).
- [ ] The commit you will deploy is merged on `main`, and its CI run is green. The image is built
      on every push to `main` even when CI is red (`.github/workflows/image.yml:5`), so check CI yourself.
- [ ] You have the full 40-character commit SHA and wrote it down.
- [ ] Before 27 December, or the commit has no migration (see [the freeze](#6-the-freeze-27-december)).

### During

- [ ] Check out that SHA on the VM (step 2.1), then run `deploy.sh` (step 2.2).
- [ ] The last line says `Deployed <stack> with tag <sha>. The app is healthy.`
- [ ] `dc ps -a` shows `postgres` and `app` as `healthy` (step 3.1).
- [ ] The admin can sign in with `ADMIN_1_EMAIL` (step 2.4).

### After

- [ ] The tunnel shows the right number of connectors (step 3.4).
- [ ] You wrote down: the stack, the SHA, the time, and the result. Keep this note out of the repository.
- [ ] `/srv/tournaments/backups/` is still private (only your user can read it).
- [ ] The open rows in [Known problems](#known-problems) are still open, and you told the owner about any new one.

---

## 1. Rules that apply to every step

- **Tags are full commit SHAs.** `image.yml` tags each image with the full commit SHA of the push
  (`.github/workflows/image.yml:31`, `type=sha,prefix=,format=long`). There is no `latest`. `deploy.sh`
  warns if you use `latest` (`compose/deploy.sh:171`).
- **Staging first, then production with the same SHA.** Production runs only after staging has run
  and passed step 3 (`context.md` section 8, item 10).
- **The Compose files come from the clone.** `deploy.sh` runs with the Compose files in the clone,
  so the clone must be at the same commit as the tag (`compose/deploy.sh:187`).
- **No inbound ports.** `deploy.sh` refuses a Compose file that publishes a port (`compose/deploy.sh:184-186`).
- **Never paste a `.env` value** into a chat, an issue or this repository.

Shell helper used in the checks below: `dc` is defined in [server-setup.md step 8.2](server-setup.md#82-helper-for-the-checks).
Define it once per shell session. *Not tried yet.*

---

## 2. First deploy to staging (#227)

*Not tried yet.* Needs `server-setup.md` steps 1 to 7.

### 2.1 Check out the SHA

```
git -C /srv/tournaments/repo fetch origin
git -C /srv/tournaments/repo checkout --detach <full-commit-sha>
git -C /srv/tournaments/repo rev-parse HEAD
```

You should see the same 40 characters you wrote down. If `checkout` says local changes would be
overwritten, stop and tell the owner: nothing on a VM should be edited by hand.

Note: `server-setup.md` step 8.1 uses `git pull`. `deploy.sh` says "update the clone (git pull)" too
(`compose/deploy.sh:187`), but `pull` gives the newest `main`, which may be newer than your tag. A
detached checkout of the SHA is what keeps the Compose files and the image in step.

### 2.2 Deploy

```
sh /srv/tournaments/repo/compose/deploy.sh staging <full-commit-sha>
```

On the first deploy you should see, in this order (the exact text comes from `compose/deploy.sh`):

1. `Image that will run (tag <full-commit-sha>):` and the image name.
2. `No data volume and no earlier deploy: this is the first deploy, so there is nothing to back up.`
3. `Pulling the images...`
4. `Starting the database and running the migrations...`
5. `Starting the stack...`
6. `Waiting for the app health check (up to 120 seconds)...`
7. `Deployed staging with tag <full-commit-sha>. The app is healthy.`

On a later deploy, step 2 is replaced by `Backing up the database to .../staging-<time>.dump (it holds
personal data: keep it private)`.

| You see | What to do |
|---|---|
| `DEPLOY FAILED: the migrations failed` | The app was not started. Run `dc logs --tail 50 migrate` and tell the owner. |
| `DEPLOY FAILED: the app is not healthy` | Run `dc logs --tail 50 app`. The most common cause is step 2.4 (a half-filled admin pair) or a wrong `.env` value. Fix the `.env` (step 7 of `server-setup.md`), then run the same command again. |
| `DEPLOY FAILED: the stack did not start` | Run `dc ps -a` and `dc logs --tail 50 cloudflared-1`. |
| `This was the first deploy: there is no healthy tag to go back to.` | Normal on a first deploy. Fix the cause and run the same SHA again. |
| `the backup failed` or `the backup cannot be read back` | Nothing was changed. Run `dc ps -a`. On a first deploy there is no backup to take, so this message should not appear. Tell the owner. |
| `another deploy of staging is running (process N)` | Wait. A lock left by a dead process is removed by the next run. |
| `.env must have mode 600` | Run the `chmod` command the message shows. |
| `this .env was made for the stack ...` | You are on the wrong VM, or used the wrong file. |
| `pull failed` | The tag does not exist, or the VM cannot pull the image (`server-setup.md` step 2.2). |

### 2.3 Check the state

```
dc ps -a
```

You should see `postgres` and `app` as `healthy`, `cloudflared-1` and `cloudflared-2` as `running`, and
`migrate` as `exited (0)`. *Not tried yet.* (Same as `server-setup.md` [step 8.3](server-setup.md#83-state).)

### 2.4 Create the two admin accounts (#251, ADM-001 item 3)

The admin accounts come from six `.env` lines: `ADMIN_1_EMAIL`, `ADMIN_1_PASSWORD`, `ADMIN_1_NAME`,
and the same three with `ADMIN_2_`. `init-env.sh` asks for them when it makes the `.env`
(`compose/init-env.sh:215-220`). The emails and names are not secret; the passwords are. Each pair is
optional, so one admin alone is allowed.

**When they are created.** Not in `deploy.sh`. The app creates any account that does not exist yet
when it starts (`apps/server/src/index.ts:31`). The log line says so:

```
dc logs app | grep "Admin accounts checked"
```

You should see one line `Admin accounts checked at start` with `created` and `rehashed` counts.
Sign-in with the first admin then works on the admin screen of the web app. *Not tried yet.*

**Half-filled or short values.** If only an email or only a password is set, or a password is shorter
than 12 characters, the app stops at start and names the variable, never its value
(`apps/server/src/modules/auth/seed.ts`, `apps/server/src/index.ts:30-35`). The deploy then ends with `the app is not
healthy`. Fix the line in the `.env`, then deploy the same SHA again.

**Check that sign-in is mounted** (`server-setup.md` [step 8.9](server-setup.md#89-admin-sign-in-is-mounted)).
*Not tried yet.*

**What changing the admin lines later does NOT do.**

| You change in the `.env` | What happens |
|---|---|
| `ADMIN_1_PASSWORD` | Nothing. An existing account is never changed at start (`seed.ts`, the comment on `seedAdmins`). The old password still works. |
| `ADMIN_1_NAME` | Nothing for an existing account. |
| `ADMIN_1_EMAIL` | A **second** admin account is created for the new email at the next start. The first account stays and can still sign in (`compose/.env.example`, the admin comment). |
| Emptying or removing the `ADMIN_*` lines | No account is removed. |

**To change a password on purpose** (the only way that changes an existing account):

```
dc exec app node apps/server/dist/modules/auth/cli-create-admin.js
```

It asks for the email, the password (not shown while typed) and the name. An email that already exists
gets the new password, its sessions are signed out, and the account is made admin again
(`apps/server/src/modules/auth/create-admin.ts:51-61`). It prints `Admin account created successfully.`
even when it only changed a password. *Not tried yet.* The root `.env.example` names
`pnpm --filter server admin:create` instead; that is the developer command and not the one for a VM.

### 2.5 Check the public side

```
curl -sI https://<staging-host>/
```

You should see `HTTP/2 200` and `referrer-policy: no-referrer`. `502` or error `1033` means the tunnel
is not connected (`server-setup.md` [step 8.7](server-setup.md#87-from-outside)). *Not tried yet.*

---

## 3. Check that a deploy is healthy

A deploy is healthy when sections 2.4, 2.5, 3.3 and 3.4 pass. The same checks apply to production.

### 3.1 The health check the stack uses today

The Compose file checks the app with `GET /` on its own port and passes on any answer below 500
(`compose/compose.yml:64-75`, and the same in `staging.yml` and `production.yml`). `deploy.sh` waits
for that check (`compose/deploy.sh:298`).

**That is not a database check.** A page that loads proves the app runs, not that it can reach Postgres.

### 3.2 The health check after #256

Issue #256 makes `GET /health` answer from Postgres and the LISTEN connection. When it is merged, the
Compose files must point the app check at `/health`, and then a `healthy` app means the database
answers too. The exact status codes come with #256; read them there before you rely on them.
**This page needs #256 to be merged and the Compose files to be changed.** Until then, `/health` does not
exist on the server: do not use it for a check (`server-setup.md` step 8.11). *Not tried yet.*

### 3.3 Check the containers

```
dc ps -a
```

Same as step 2.3. *Not tried yet.*

### 3.4 Check the tunnel

Cloudflare: **Networking**, **Tunnels**. The stack's tunnel shows **Healthy** with **exactly two**
connectors. Full details: [server-setup.md step 8.6](server-setup.md#86-the-tunnel). *Not tried yet.*

---

## 4. Promote the same tag to production (#250)

*Not tried yet.* Only after staging has passed section 3 on the same SHA.

1. On the production VM, check out the same SHA (step 2.1), with `<stack>` = `production`.
2. Run:

   ```
   sh /srv/tournaments/repo/compose/deploy.sh production <full-commit-sha>
   ```

   You should see the same lines as step 2.2, and `Deployed production with tag <full-commit-sha>.
   The app is healthy.` The first production deploy has no backup to take (no earlier deploy).

3. Check with section 3, using the production helper (`server-setup.md` step 8.2 with `production`).
4. The production tunnel shows two connectors after the deploy. Before it, the production tunnel was
   **Inactive** and the staging tunnel had exactly two connectors ([step 8.6](server-setup.md#86-the-tunnel)).

If the script says `this .env was made for the stack 'staging', not 'production'`, you are on the wrong
VM or used the wrong file: stop. Nothing was changed (`compose/deploy.sh:125`).

---

## 5. Roll back to the previous tag

*Not tried yet.* Short version: deploy the SHA you wrote down for the last good deploy.

### 5.1 The normal way

Give the full SHA of the last good deploy. Do not rely on `previous` unless you have checked the
state file (step 5.2).

```
sh /srv/tournaments/repo/compose/deploy.sh staging <last-good-sha>
```

Or use `previous`, which the script takes from its state file (`compose/deploy.sh:160-166`):

```
sh /srv/tournaments/repo/compose/deploy.sh staging previous
```

`previous` means the last healthy tag. After a good deploy that is the one before it. After a
failed deploy it is the last healthy tag. Running `previous` twice goes back and forth
(`server-setup.md` [step 8.11](server-setup.md#811-deploy-a-newer-tag-or-go-back)).
*Not tried yet.*

### 5.2 See which tags the script remembers

```
cat /srv/tournaments/.deploy-staging.tags
```

You should see three lines: `healthy=<sha>`, `previous_healthy=<sha>`, and `started=` (empty after a
good deploy, the new SHA after a deploy that did not finish). The file holds no secret. Do not edit it
by hand. *Not tried yet.*

### 5.3 The backup that the rollback takes

A rollback runs the same steps as a deploy, so it takes a new backup first (`compose/deploy.sh:264-278`).
Each dump goes to `/srv/tournaments/backups/` and holds personal data: keep that folder private.

`--skip-backup` is for going back when the backup itself fails. The script allows it only for the last
healthy tag or the one before it (`compose/deploy.sh:172-174`). Use it only when the owner agrees.

### 5.4 When the newer version already ran a migration

This is the hard case. **The script does not undo a migration.** Old code then runs against the new
database schema (`compose/deploy.sh:209`, `:307`).

1. Look at what the newer migration does. On the VM, in the clone:

   ```
   git -C /srv/tournaments/repo diff --stat <last-good-sha> <new-sha> -- apps/server/migrations
   ```

   You should see the new migration files. Then read them: a migration that only **adds** a table or a
   nullable column is usually safe for the old code. A migration that **drops, renames, or makes a
   column required** (`DROP`, `RENAME`, `SET NOT NULL`) is not. *Not tried yet.*
2. If the old code can cope, roll back (step 5.1). The old `migrate` container runs again; it should
   apply nothing new, and the log will say so. *Not tried yet.*
3. If the old code cannot cope, **do not roll back on your own.** Tell the owner. The two ways out are:
   a fix that goes forward (a new SHA, merged, deployed, before 27 December), or restoring the database
   from the backup dump. The repository has no restore script. Restore steps are to be written and
   tested at the 28 December rehearsal (`docs/development.md`, *Event day*). Do not restore a dump
   yourself before then.

---

## 6. The freeze (27 December)

- **Code freeze 27 December 2026.** Dress rehearsal at the venue on **28 December**, including a real
  iPhone run of the referee flow (`context.md` section 3).
- **No database migration after the freeze** (`AGENTS.md`, section 0). Before every deploy after
  27 December, check the migration folder against the healthy tag:

  ```
  git -C /srv/tournaments/repo diff --stat <healthy-sha> <new-sha> -- apps/server/migrations
  ```

  It must print nothing. If it prints a migration file, stop and tell the owner. *Not tried yet.*
- The script does not stop a migration after the freeze. Its only reminder is a line of text
  (`compose/deploy.sh:307`). The check above is the real guard.
- The rehearsal on 28 December tests the SHA that is in production on 27 December. Any change made after
  the freeze must contain no migration (the check above), and follows the same steps.

---

## Known problems

Check this table before a deploy. Do not fix a problem by editing files on a VM. When the issue is
merged, remove the row. Problems in scripts are reported and not changed by this page.

| What you will see or risk | Where | Issue |
|---|---|---|
| A broken database can still pass the app check: the check uses `GET /`, which answers under 500 without the database. | `compose/compose.yml:64-75`, `staging.yml`, `production.yml`; `deploy.sh:298` | #256 (not merged) |
| `previous` after a failed pull or backup goes two versions back, not to the tag that still runs. The state file only records a deploy once it starts. | `compose/deploy.sh:162`, `:283`, `:286` | none yet |
| No script restores a database dump. The restore steps are not written. | `compose/deploy.sh:244`; `docs/development.md`, *Event day* | none yet |
| Backups hold personal data. The script keeps the 10 newest per stack. Nothing in the scripts removes a deleted player from these dumps. | `compose/deploy.sh:240-261` | none yet |
| `dc up -d` may start the `migrate` service a second time after the migration step. It should apply nothing new; check the log. | `compose/deploy.sh:293`; `compose/compose.yml:20-31` | none yet (not tried) |
| The Compose files follow the clone, not the tag. The script only prints a reminder. | `compose/deploy.sh:187` | none yet |
| No script blocks a migration after 27 December; only a text reminder. | `compose/deploy.sh:307` | none yet |
| The root `.env.example` names `pnpm --filter server admin:create` for a password change. On a VM use the `dc exec app node ...cli-create-admin.js` command in step 2.4. | `.env.example:26` | none yet |
| `init-env.sh` says the admin settings are not passed to the app "until #697". `compose.yml` passes them now. The comment is stale. | `compose/init-env.sh:17-18`; `compose/compose.yml:45-50` | none yet |

---

## Related

- [server-setup.md](server-setup.md): the VMs, tunnels, mail, Turnstile, Sentry and the `.env` file.
- [README.md](README.md): all runbooks.
- `docs/specs/admin.md` (ADM-001), `docs/specs/platform.md` (PLT-008).
