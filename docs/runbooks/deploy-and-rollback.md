# Runbook: deploy, check, promote and roll back

For the owner. Serves #227 (first deploy to staging), #251 (admin accounts), #250 (promote to production)
and #679. Requirements: ADM-001 item 3 (`docs/specs/admin.md`), PLT-008 item 3 (`docs/specs/platform.md`).
Nothing is marked delivered by this page. Read [server-setup.md](server-setup.md) first: VMs, tunnels,
mail, Turnstile, Sentry and `.env` are there, and this page links to them.

**Every step on this page is not tried yet.** Written from `main` on 17 December 2026.

---

## ROLLBACK (read this first)

1. **Do not use `previous`.** Use the full SHA you wrote down for the last good deploy, or the SHA printed
   after `Way back to the last healthy tag` in a failure output.
2. If the script says `Nothing was changed`, **do not roll back.** The running version is unchanged.
3. **Check out that SHA first** (section 2.1 with `<last-good-sha>`). Clone and tag must match.
4. Run `sh /srv/tournaments/repo/compose/deploy.sh <stack> <last-good-sha>`. If it fails, its output is private
   (PRV-005 item 6, section 2.2): never paste it anywhere.
5. If the newer version ran a migration, read section 5.2 before anything else.
6. A first production deploy has no earlier tag: **no way back** from it (section 4).
7. **The production cluster** rolls back with `cluster-deploy.yml -e image_tag=previous` (or the older full SHA),
   one node at a time: [cluster.md, 5.3](cluster.md#53-roll-back). Points 1 to 6 are for staging and the single-node
   fallback.

---

## 1. Checklist

**Before**
- [ ] server-setup steps 1 to 7 are done for this stack, including the `.env`.
- [ ] The SHA is merged on `main` and its run of the main pipeline (`.github/workflows/main.yml`) is green. The
      pipeline pushes the image only after that run's checks and tests passed. Images pushed before the pipeline
      (by the old `image.yml`) were built even when CI was red, so check their CI yourself.
- [ ] You wrote down the full 40-character SHA. It is before 27 December, or the commit has no migration (section 6).

**During**
- [ ] Check out the SHA (2.1), run `deploy.sh` (2.2). The last line is `Deployed <stack> with tag <sha>. The app is healthy.`
- [ ] `dc ps -a` shows `postgres` and `app` healthy (2.3). The admin signs in at `/admin/sign-in` (2.4).

**After**
- [ ] The tunnel shows two connectors ([server-setup 8.6](server-setup.md#86-the-tunnel)).
- [ ] You noted the stack, SHA, time and result, outside the repository. `/srv/tournaments/backups/` is private.

---

## 2. Deploy (the first one goes to staging, #227)

Needs server-setup steps 1 to 7. `dc` is the helper from [server-setup 8.2](server-setup.md#82-helper-for-the-checks).

### 2.0 The Ansible route, from WSL (normal way)

Needs server-setup step 2.0 (Ansible installed in WSL, inventory in `~/.config/tournaments/inventory.yml`)
and step 7 (the `.env`, made by hand). Ansible checks out the SHA on the VM, refuses anything but a full
40-character SHA, stops before anything changes if the `.env` is missing or the clone has local changes,
runs `compose/deploy.sh` as the deploy user, then asks the app for `/health` from inside the VM (it must
answer `200`), and removes old images of this app (the current and the previous healthy tag stay).

Run it from the WSL clone, in `compose/ansible`. First update that clone, so the playbooks are the ones you
want (the playbooks are not checked against the SHA you deploy; the VM's clone is):

```
git -C ~/src/tournaments fetch origin
cd ~/src/tournaments/compose/ansible
~/.venvs/tournaments-ansible/bin/ansible-playbook -i ~/.config/tournaments/inventory.yml deploy.yml \
  -e release_sha=<full-commit-sha> --ask-become-pass
```

`--ask-become-pass` asks for the VM's `sudo` password in the terminal. Write the full commit SHA: the playbook
refuses a short one, a branch name, `latest` and `previous`.

You should see `Deployed staging with tag <full-commit-sha>. /health answered 200 inside the VM.` and
`PLAY RECAP` with `failed=0`. On a failure the playbook stops and shows the script's own output, including
the way back. The table in section 2.2 says what each message means. **That output is private** (PRV-005 item 6, section
2.2): never paste it anywhere.

The manual route (2.1 and 2.2) does the same by hand and is the fallback.

### 2.0a Automatic deploys to staging (self-hosted runner)

Every push to `main` is deployed to **staging only**, by one pipeline run (PLT-008 item 7). All jobs are defined
once, in the reusable workflow `.github/workflows/pipeline.yml`; two entry workflows call it:

| Entry | Starts on | Runs |
|---|---|---|
| `.github/workflows/pr.yml` | a pull request to `main` | the checks and tests stages only; no image push, no deploy, nothing on a self-hosted runner |
| `.github/workflows/main.yml` | a push to `main`, or a manual run | the same stages, then pushes the image, then deploys staging |

The stages run in order, and the jobs inside a stage run at the same time:

1. `checks` (lint, type check, no tracked `.env`, schema matches migrations, i18n keys, build), `factory`, and
   `pr-body` (pull requests only).
2. `tests` (rules and web, server 1/2, server 2/2), `playwright-webkit` (1/6 to 6/6), `image smoke`.
3. The `ci` gate: green only when every job above passed.
4. Main entry only: push the image to GHCR, tagged with the full commit SHA, then deploy staging.

The deploy job exists only in `main.yml`, so pull request code never reaches the staging runner. It runs on a
self-hosted runner on the staging VM (labels `self-hosted`, `staging`) and calls `compose/ansible/deploy-local.yml`,
which does the same checks and the same `compose/deploy.sh` run (backup, migrate, start, health check) as 2.0, on the
VM itself. The runner only connects out to GitHub, so no inbound port is opened. Production has no runner and no
workflow: promote by hand (section 4).

One-time install, from WSL, after the VM is set up (server-setup steps 1 to 7). Create a registration token on
GitHub (repository Settings, Actions, Runners, New self-hosted runner) and pass it once in the environment, so it is
not in the shell history or the process list; it is never stored:

```
read -rs GITHUB_RUNNER_TOKEN && export GITHUB_RUNNER_TOKEN
~/.venvs/tournaments-ansible/bin/ansible-playbook -i ~/.config/tournaments/inventory.yml runner.yml \
  --limit vm-staging --ask-become-pass
unset GITHUB_RUNNER_TOKEN
```

The role also installs a job guard on the VM (`/usr/local/libexec/tournaments-runner-guard.sh`, owned by root, run by
the runner before every job through `ACTIONS_RUNNER_HOOK_JOB_STARTED`). It fails every job except the main entry's
(`main.yml`) from `main` of this repository, started by a push to `main` or by hand. (Until the runner role is
re-applied with this rule, the guard installed earlier admits only the old `deploy-staging.yml`; re-run `runner.yml`
as above before the pipeline is merged.) This is what stops a
branch or a pull request that edits a workflow to ask for the `staging` runner: the workflow file alone cannot.

Rules: the runner must never run pull request code (the deploy job runs only from `main`, on a push or by hand,
and refuses a SHA that is not on `main`; the job guard refuses everything else), the runner is registered on this repository only
(a repository owned by a user account has no runner groups), and the staging VM's `.env` stays by hand. Because the repository is public, also set Settings, Actions, General, "Fork pull request workflows
from outside collaborators" to **Require approval for all outside collaborators**: a fork's pull request can
change a workflow to ask for the `staging` runner; the approval is the second barrier, after the job guard. A deploy that fails
stops with its exit code; the script's own output and its way back are in
`/srv/tournaments/deploy-logs/<sha>.log` on the VM (mode 600, the deploy user only), never in the public workflow
log. That file is private (PRV-005 item 6, section 2.2): read it on the VM, never paste a line of it anywhere.
Each deploy from the pipeline keeps the newest 5 of these files and deletes the older ones (PLT-005 item 4), so copy
nothing off the VM to save it: look at a failed deploy's file before 5 more deploys. A VM that already runs needs
nothing by hand: the first deploy with this change (#1583) deletes the old files. To check, as `deploy` on the staging VM:
`ls -lt /srv/tournaments/deploy-logs` shows at most 5 files, the newest one of the last deploy (*not tried yet*).
After going back to a SHA from before #1583 there can be more, until the next deploy that has it.

Runs of the main entry queue one at a time and a running one is never cancelled (concurrency group `pipeline-main`).
A run deploys its own SHA once it has pushed that SHA's image, even when `main` has moved on by bot-only commits
(the roadmap refresh); it skips the deploy, with a notice, when a newer commit by anyone else is on `main`, because
that commit's own run deploys it. To redeploy or go back by hand, run the main pipeline from the Actions tab with
the `sha` input set to a full SHA on `main` whose image is already in GHCR: that run deploys only, with no checks,
tests or build. With `sha` empty it runs the whole chain for the head of `main`. Or use 2.0.

### 2.1 Check out the SHA

```
git -C /srv/tournaments/repo fetch origin
git -C /srv/tournaments/repo checkout --detach <full-commit-sha>
git -C /srv/tournaments/repo rev-parse HEAD
```

You should see the same 40 characters. If `checkout` refuses because of local changes, stop and do not
edit files on the VM. After a detached checkout, `git pull` fails with `You are not currently on a branch`:
use this step instead. Ignore the `update the clone (git pull)` line the script prints.

### 2.2 Deploy

```
sh /srv/tournaments/repo/compose/deploy.sh <stack> <full-commit-sha>
```

On a first deploy you should see, in this order:

1. `Compose files must match this tag: update the clone (git pull) before you deploy.`
2. `Image that will run (tag <sha>):` and the image name.
3. `No data volume and no earlier deploy: this is the first deploy, so there is nothing to back up.`
4. `Pulling the images...`, then `Starting the database and running the migrations...`
5. The migrate container's output, ending with `Migrations applied`. It is printed even when no migration was new.
6. `Starting the stack...`, then `Waiting for the app health check (up to 120 seconds)...`
7. `Deployed <stack> with tag <sha>. The app is healthy.`

On a later good deploy, line 3 is `Backing up the database to ...`, and two more lines follow line 7:
`Go back to the previous healthy tag with: sh ... previous ...` (ignore it: use section 5) and
`Old code must cope with the new database schema: ...`. A retry after a failed first deploy takes a backup.

**The output of a failed deploy is private (PRV-005 item 6).** After `DEPLOY FAILED` it shows the last lines of the
containers' logs. `cloudflared`'s lines can hold the full address of a failed request, with the token of a player's
personal link or of an admin's emailed password-reset or verification link. Read it on the VM; never paste it into an issue, a chat, a document or a
support request. To ask for help, copy only the `DEPLOY FAILED: ...` line. An admin whose reset link failed to open asks
for a new one and finishes the reset.

| You see | What to do |
|---|---|
| `DEPLOY FAILED: the migrations failed. The app was not started.` | Read the `Migration failed: ...` line in the output above. `dc logs migrate` shows nothing useful: `dc run --rm` removes the container. Fix the cause, deploy again. |
| `DEPLOY FAILED: the stack did not start (cloudflared waits for a healthy app)` **or** `DEPLOY FAILED: the app is not healthy` | Run `dc logs --tail 50 app` first. A crashing app stops the tunnel from starting. Usual causes: a half-filled admin pair, or a wrong `.env` value (2.4, server-setup step 7). An app that runs but is not healthy answers `503` on `/health`: the database does not answer, a migration is missing, or the LISTEN connection is down (section 3). Fix it, deploy again. |
| `the backup failed` or `the backup cannot be read back` | `Nothing was changed.` The running version is the same as before. Run `dc ps -a`: is `postgres` healthy, and is the disk full (`df -h`)? Fix that, deploy again. |
| `pull failed. Nothing was changed.` | The tag does not exist, or the VM cannot pull it ([server-setup 2.2](server-setup.md#22-the-image-in-ghcr)). |
| `This was the first deploy: there is no healthy tag to go back to.` | Normal after a first deploy. Fix the cause, deploy the same SHA again. |
| `another deploy of <stack> is running (process N)` | Wait. A lock left by a dead process is removed by the next run. |
| `.env must have mode 600`, `this .env was made for the stack ...`, `placeholder values` | server-setup step 7. |

### 2.3 Check the state

```
dc ps -a
```

`postgres` and `app` are `healthy`, `cloudflared-1` and `cloudflared-2` are `running`, `migrate` is
`exited (0)`.

### 2.4 The two admin accounts (#251, ADM-001 item 3)

The six `.env` lines are `ADMIN_1_EMAIL`, `ADMIN_1_PASSWORD`, `ADMIN_1_NAME` and the same with `ADMIN_2_`.
`init-env.sh` asks for them (`compose/init-env.sh:273-278`). Each pair is optional.

**They are created by the app, not by `deploy.sh`,** at each start (`apps/server/src/index.ts:31`). Check:

```
dc logs app | grep "Admin accounts checked"
```

You should see `Admin accounts checked at start` with `created` and `rehashed` counts. That line also proves
the app reached the database at start.

A half-filled pair or a password under 12 characters stops the app at start; the log names the variable,
never its value (`apps/server/src/index.ts:30-35`). Fix the `.env` line, deploy the same SHA again.

Sign in at `https://<staging-host>/admin/sign-in` with `ADMIN_1_EMAIL`, then check `ADMIN_2_*` the same way.

**What changing the admin lines later does NOT do**

| You change in the `.env` | What happens |
|---|---|
| `ADMIN_1_PASSWORD` | Nothing. An existing account is never changed at start (`seed.ts`, comment on `seedAdmins`). The old password works. |
| `ADMIN_1_NAME` | Nothing for an existing account. |
| `ADMIN_1_EMAIL` | A **second** admin account is created at the next start. The first stays. |
| Emptying or removing `ADMIN_*` | No account is removed. |

To change a password on purpose: `dc exec app node apps/server/dist/modules/auth/cli-create-admin.js`. It asks
for the email, the password (not shown while typed) and the name. An existing email gets the new password, its
sessions are signed out, and it is made admin again (`apps/server/src/modules/auth/create-admin.ts:51-61`).
It prints `Admin account created successfully.` even then.

---

## 3. Is the deploy healthy?

Healthy means all four hold: `dc ps -a` shows `postgres` and `app` healthy (2.3); the
`Admin accounts checked at start` line appears (2.4); the public address answers `200` (`curl -sI https://<staging-host>/`, `HTTP/2 200`; `502` or error `1033` means the tunnel is down, see [server-setup 8.7](server-setup.md#87-from-outside)); the tunnel
shows two connectors.

`/health` answers `200` only when the database answers, the migrations are applied and the LISTEN connection is up;
otherwise `503`. Check it after each deploy, from outside:

```
curl -s -o /dev/null -w '%{http_code}\n' https://<staging-host>/health
```

The expected output is `200`.

The Compose health check of `app` asks the same `GET /health` inside the container and passes only on `200`
(`compose/compose.yml`, `staging.yml`, `production.yml`; #820). It runs every 10 seconds; failures in the first
30 seconds after a start do not count, and the first `200` ends that wait at once. Five failures in a row make
`app` `unhealthy` (about 50 seconds after the database goes away), so `deploy.sh` stops with
`DEPLOY FAILED: the app is not healthy` and prints the way back. The check from outside above still proves the tunnel.

---

## 4. Promote the same SHA to production (#250)

Only after staging passed section 3 with the same SHA.

**On the production cluster** (PLT-015, PLT-008 item 3) the same SHA goes on with
`cluster-deploy.yml -e image_tag=<full-commit-sha>`, one node at a time, and goes back with `-e image_tag=previous`:
[cluster.md, section 5](cluster.md#5-everyday-operations). The steps below are for the single-node production
fallback (`compose/production.yml`, [cluster.md, section 10](cluster.md#10-the-single-node-fallback-composeproductionyml)).

1. Check out the SHA on the production VM (2.1 with `<stack>` = `production`).
2. Run `sh /srv/tournaments/repo/compose/deploy.sh production <full-commit-sha>`. If it fails, its output is private
   (PRV-005 item 6, section 2.2).
3. Check with section 3, using the production helper.

**The first production deploy has no earlier healthy tag.** If it fails, the script says
`This was the first deploy: there is no healthy tag to go back to.` and there is no way back. So deploy one SHA
that staging has already run and passed to production **well before 27 December**. After that, the freeze build
has a healthy tag to return to.

If the script says `this .env was made for the stack 'staging'`, you are on the wrong VM. Stop (`compose/deploy.sh:125`).

---

## 5. Roll back

### 5.1 The way back

**Ansible route (normal way):** from `compose/ansible` in the WSL clone, with the SHA you wrote down:

```
~/.venvs/tournaments-ansible/bin/ansible-playbook -i ~/.config/tournaments/inventory.yml rollback.yml \
  -e release_sha=<last-good-full-sha> --ask-become-pass
```

If it fails, the output it shows is private (PRV-005 item 6, section 2.2): never paste it anywhere.

The playbook requires the full SHA (`previous` is refused) and runs the same steps as deploy, including the
backup. It never restores a database. It skips the backup only if you add `-e release_skip_backup=true`, which
the owner must ask for; the script then allows it only for a tag it recorded as healthy.

**Manual route:**

1. Check out the SHA of the last good deploy (2.1 with `<last-good-sha>`).
2. Run `sh /srv/tournaments/repo/compose/deploy.sh <stack> <last-good-sha>`. If it fails, its output is private
   (PRV-005 item 6, section 2.2).

The script takes a new backup first (`compose/deploy.sh:264-278`). Each dump in `/srv/tournaments/backups/` holds
personal data. The state file `/srv/tournaments/.deploy-<stack>.tags` lists `healthy`, `previous_healthy` and
`started`. Read it if you want, never edit it.

If the backup fails (`Nothing was changed.`), the rollback did not start and the bad version still runs. Look at
`dc ps -a` and `df -h` first. If play is waiting and the backup still fails, go back without one; everything that
happened since the newest dump is then not backed up:

```
sh /srv/tournaments/repo/compose/deploy.sh <stack> <last-good-sha> --skip-backup
```

The script allows it only for the last healthy tag or the one before it (`compose/deploy.sh:172-174`). If it fails, its
output is private (PRV-005 item 6, section 2.2).

### 5.2 When the newer version ran a migration

The script does not undo a migration (`compose/deploy.sh:209`). Find the migrations between the two SHAs (after 2.1):

```
git -C /srv/tournaments/repo diff <last-good-sha> <new-sha> -- 'apps/server/migrations/*.sql'
```

- **Empty:** no migration. Roll back as in 5.1.
- **Only additions** (a new table, or a new nullable column or one with a default): the old code usually runs.
  Roll back as in 5.1, then check section 3.
  The SSTZ migrations (0033 and later, #1648 and #1655) are of this kind: roll back as in 5.1, on 29 December too. After going
  forward again, see [data-model.md](../data-model.md#the-players-state-and-the-categorys-pool-migration-0033-1668) for
  club marks set in between.
- **`DROP`, `RENAME` or a new `NOT NULL` without a default:** the old code may fail. Do this:
  - **28 December (rehearsal):** do not restore. Roll back only if the migration is additions-only. Otherwise
    leave the new version running, open a GitHub issue with the SHA and the error line (no player data), and
    wait for the fix.
  - **29 December (event day):** do not roll back and do not restore. Leave the new version running and open the
    issue the same way.

The restore command is `compose/restore.sh` (#748, what it does: [platform-operations.md](../guide/platform-operations.md#restore-a-backup)).
The steps are in [development.md](../development.md#restore-a-dump-into-an-empty-database-plt-007-item-2) (#228) and are
tried at the rehearsal by #252. Until then, do not restore a dump yourself.

---

## 6. The freeze (27 December)

- Code freeze 27 December 2026. Dress rehearsal at the venue on **28 December**, including a real iPhone run of the
  referee flow (`context.md` section 3).
- **No database migration after the freeze** (`AGENTS.md`, hard facts). Before each deploy after 27 December:

  ```
  git -C /srv/tournaments/repo diff <healthy-sha> <new-sha> -- 'apps/server/migrations/*.sql'
  ```

  It must print nothing but the SSTZ migrations of #1648 and #1655 (0033 and later), which the owner allowed on 28 December: each
  only adds tables and columns. If it prints anything else, stop and open an issue (no player data). The script only reminds you
  (`compose/deploy.sh:307`); this command is the real guard.

---

## Known problems

Check this table before a deploy. Do not fix a problem by editing files on a VM. Remove a row when its issue is merged.
Problems in the scripts are reported, not changed here.

| What you will see or risk | Where | Issue |
|---|---|---|
| `previous` after a failed pull or backup goes one version too far. Use the SHA instead (section 5). | `compose/deploy.sh:162`, `:283`, `:286` | none yet |
| The restore steps are written but not tried yet. | `docs/development.md`, Restore a dump | #252 (test) |
| Backups hold personal data. The script keeps the 10 newest per stack; nothing removes a deleted player from them. | `compose/deploy.sh:240-261` | none yet |
| The Compose files follow the clone, not the tag; the script only prints a reminder. | `compose/deploy.sh:187` | none yet |
| No script blocks a migration after 27 December. | `compose/deploy.sh:307` | none yet |
| The Ansible route (section 2.0, 5.1) was tried only on a disposable container, not on a VM or with GHCR. | `compose/ansible/` | #833 |
