# Runbook: the load test and the rehearsals

For the owner. Serves #407 (load test on staging), #433 (dress rehearsal on staging), #275 (venue
rehearsal on 28 December) and #681. Requirements: LIV-010 (`docs/specs/live.md`), PLT-010 item 1 and
PLT-011 items 2 and 3 (`docs/specs/platform.md`). Nothing is marked delivered by this page.

Read first: [deploy-and-rollback.md](deploy-and-rollback.md) (staging must be deployed and healthy) and
[server-setup.md](server-setup.md) (placeholders, the `dc` helper). The load test's own instructions,
options and report format are in [`load/README.md`](../../load/README.md); this page does not repeat them.

**What was tried.** Written from `main` on 18 December 2026. On a developer machine with a local Postgres
16, these were tried and gave the output quoted on this page: the production guard of every script
(section 1.3), `pnpm load seed`, `pnpm load run --smoke`, `pnpm auto-play`, the player list command (2.2),
and setting a database aside and making an empty one (2.3, with plain `psql`, not through Docker).
**Nothing was tried on staging, production, a VM, Cloudflare or a real phone.** Every step that needs one of
them is marked *not tried yet*.

---

## Order

```
Before 24 Dec   1. Keep the scripts away from production (read once)
24–25 Dec       2.3 then 2.1: an empty staging database and the load seed
                3. Load test on staging (#407)            -> commit the result
                6. Clear staging
26–27 Dec       2. A prepared tournament on staging again
                4. Dress rehearsal on staging (#433)      -> file every problem as an issue
27 Dec          freeze; deploy the freeze SHA to staging and production (deploy-and-rollback.md)
28 Dec          2. A prepared tournament on staging again
                5. Venue rehearsal (#275)
                6. Clear staging
```

## Placeholders

The placeholders of [server-setup.md](server-setup.md#placeholders) apply. This page adds:

| Placeholder | Meaning |
|---|---|
| `<staging-pin>` | The referee PIN of staging, 6 to 8 digits. **Never the production PIN.** |
| `<date>` | The day of the run, `yyyy-mm-dd`. |
| `<postgres-container-ip>` | The staging Postgres container's address inside the VM (step 2.1). |
| `<postgres-password>` | `POSTGRES_PASSWORD` of the staging `.env`, from your password manager. |

## Your machine

The load test and auto-play run on your own machine (WSL or Linux), not on a VM: the app image holds neither
`load/` nor `tsx`.

```bash
git -C ~/src/tournaments fetch origin
git -C ~/src/tournaments checkout --detach <full-commit-sha>
cd ~/src/tournaments
pnpm --version
pnpm install --frozen-lockfile
```

Use the SHA that staging runs. `pnpm --version` must be 12 or later and `node --version` 20 or later
(`package.json`, `engines`). With an older pnpm, `pnpm install` stops with `ERR_PNPM_UNSUPPORTED_ENGINE`:
install pnpm 12 (`npm i -g pnpm@12`) and run it again.

Give the PIN through a hidden prompt, so it lands neither in the shell history nor on the screen:

```bash
read -rs REFEREE_PIN && export REFEREE_PIN
```

Type `<staging-pin>` and press Enter. Nothing is shown. Both scripts read `REFEREE_PIN` and never print it.

---

## 1. Keep seed and auto-play away from production

### 1.1 The guard as it is

All four scripts call `ensureNotProduction` (`apps/server/src/lib/prod-guard.ts`, from #151). It stops the
script **before anything is sent or written** when either holds:

- `NODE_ENV` is `production` in the shell that runs the script, or
- the address the script uses contains the text `prod`, `production` or `supabase.co`.

| Command | Address it checks | Refused when | Override flag |
|---|---|---|---|
| `pnpm seed` (PLT-011 item 1, `apps/server/src/modules/tournament/seed.ts`) | `DATABASE_URL` | as above | `--allow-prod` |
| `pnpm auto-play` (PLT-011 item 2, `apps/server/src/scripts/auto-play.ts`) | `--base-url`, else `AUTO_PLAY_BASE_URL` | as above | `--allow-prod` |
| `pnpm load seed` (`load/seed.ts`) | `DATABASE_URL` | as above, **and** when the database already holds a tournament | none |
| `pnpm load run` (`load/cli.ts`) | `LOAD_BASE_URL` | as above | none |

**Never use `--allow-prod`.** It exists only because PLT-011 item 3 asks for a flag.

### 1.2 What the guard does not catch

The address check is a text match, not a list of allowed hosts. It refuses production only if
`<production-host>` (or the database address) contains `prod`. **If your production host name does not
contain `prod`, typing it passes the guard**, and auto-play would score real matches with whatever PIN is in
`REFEREE_PIN`. If production is served on `<domain>` itself, this is the case. The owner decided on
18 December 2026 that the guard should allow only listed hosts instead; until that change is merged, what
protects production is:

- **The PIN.** Auto-play and the load test sign in as a referee. With `<staging-pin>` different from the
  production PIN, production answers `referee sign-in refused (HTTP 401)` and nothing is scored.
- **The database seeds need a database connection.** Production's Postgres publishes no port
  ([server-setup 2.4](server-setup.md#24-no-inbound-ports)). `pnpm seed` and `pnpm load seed` can reach it only
  through an SSH tunnel to the production VM that you open yourself. `pnpm load seed` also refuses a database
  that holds a tournament, and production holds one as soon as it is set up.
- **Inside a container `NODE_ENV` is `production`** (`Dockerfile`, `compose/<stack>.yml`), on staging too. So
  `dc exec app node apps/server/dist/modules/tournament/seed.js` or `.../scripts/auto-play.js` is refused on both
  VMs. Do not add `--allow-prod` to get past it on staging; run the scripts from your machine instead.

### 1.3 Habits, with pass or fail

- [ ] The staging PIN and the production PIN are different. Set them on **Nastavenie** of each stack.
- [ ] You never put `<production-host>` in `LOAD_BASE_URL`, `AUTO_PLAY_BASE_URL` or `--base-url`. Type
      `https://<staging-host>` each time; do not keep these variables in a profile file.
- [ ] You never open an SSH tunnel to the production VM's Postgres.
- [ ] Before each run, check the shell: `echo "$NODE_ENV" "$LOAD_BASE_URL" "$AUTO_PLAY_BASE_URL"`. It shows
      nothing, or the staging address.
- [ ] The guard works on your machine. This uses a made-up address and sends nothing:

  ```bash
  REFEREE_PIN=000000 pnpm auto-play -- --base-url https://prod.example.test
  LOAD_BASE_URL=https://prod.example.test REFEREE_PIN=000000 pnpm load run --smoke
  ```

  Pass: each prints a line starting `PLT-011 AC3: Refusing to run` (`auto-play`, then `load test`) and ends
  with `Command failed with exit code 1`. Tried locally on 18 December. The load test's message mentions
  `--allow-prod`, but `pnpm load run` has no such flag (`load: unknown option --allow-prod`).

**Do not use `pnpm seed` on staging.** It writes a draft tournament with no player records, no tables and a
placeholder PIN hash, so auto-play has nothing to play. On a database that already holds the tournament it
overwrites the tournament's name, date, venue and settings (tried locally: the name of a running tournament
changed). Use one of the two ways in section 2.

---

## 2. A prepared tournament on staging

The load test and auto-play play only what the referee match list shows: they need a running tournament with
tables, locked groups and matches in the table queues. There are two ways.

**The load test uses way A** (decided by the owner on 18 December 2026, answering the question of PR #980): a
fresh staging database and the load seed, so every run starts from the same tournament. Way B is for the dress
rehearsal and the venue rehearsal, where it also rehearses the console; way A works there too.

### 2.1 Way A: an empty staging database and the load seed

*Not tried yet on staging.* Needs an **empty** staging database: right after the first deploy, before anyone
sets up a tournament, or after step 2.3.

1. On the staging VM, find the database container's address:

   ```bash
   docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' tournaments_staging_postgres
   ```

   You see one address, `<postgres-container-ip>`. It can change after a deploy; look again each time.
2. On your machine, open a tunnel in a second terminal and leave it open:

   ```bash
   ssh -N -L 15432:<postgres-container-ip>:5432 <deploy-user>@<vm-address>
   ```

   It prints nothing while it runs. If it says `Connection refused` or hangs, check the address of step 1.
   **Never do this for the production VM.**
3. In the first terminal, give the database address through a hidden prompt:

   ```bash
   read -rs PGPASS && export DATABASE_URL="postgresql://tournaments:${PGPASS}@127.0.0.1:15432/tournaments"
   ```

   Type `<postgres-password>`. Then seed, with `REFEREE_PIN` set as in [Your machine](#your-machine):

   ```bash
   pnpm load seed --tables 10
   ```

   You should see (tried locally):

   ```
   load seed: 10 tables, 2 divisions, 16 groups, 64 synthetic players, 96 matches dealt into the table queues
   ```

   The seed stores the PIN as a hash; you do not set it in the console. It also starts the tournament.
4. Close the tunnel (Ctrl+C in the second terminal) and `unset DATABASE_URL PGPASS`.

| You see | What to do |
|---|---|
| `load seed: this database already holds a tournament; ... Use a fresh database.` | Nothing was changed. Make the database empty with step 2.3 and seed again. |
| `PLT-011 AC3: Refusing to run load seed ...` | `NODE_ENV` is `production` in this shell, or the address contains `prod`. Check that it is the tunnel to staging; `unset NODE_ENV`. |
| `load: DATABASE_URL is not set` | Step 3 was skipped or run in another terminal. |
| `ECONNREFUSED` or `password authentication failed` | The tunnel is closed, or the password is not staging's. |

### 2.2 Way B: set it up in the admin console

*Not tried yet on staging.* Needs no database access. Sign in at `https://<staging-host>/admin/sign-in`.

1. Make the player list on your machine. It holds the 64 synthetic names of the load seed
   (`docs/05-slovak.md` names), age 30, 32 men and 32 women. It is written outside the repository:

   ```bash
   pnpm --filter @tournaments/server exec tsx -e "import('../../load/seed.ts').then((m) => { for (const s of ['M', 'F']) for (const n of m.syntheticNames(s)) console.log(n + ', 30, ' + s) })" > ~/rehearsal-players.csv
   wc -l < ~/rehearsal-players.csv
   ```

   You should see `64`; the first line is `Jozef Horváth, 30, M` (tried locally).
2. **Nastavenie**: 10 tables (`Stôl 1` … `Stôl 10`) and the PIN `<staging-pin>` (**Uložiť PIN**)
   ([event-setup.md](../guide/event-setup.md)).
3. **Hráči**, **Importovať hráčov**: choose `~/rehearsal-players.csv`, **Zobraziť náhľad** (64 rows
   **V poriadku**), **Pokračovať**, **Importovať 64 hráčov** ([admin-import.md](../guide/admin-import.md)).
4. **Kategórie**: **Potvrdiť zaradenie** on the suggested split, then **Spustiť kategóriu** for each division
   that has players ([divisions-and-groups.md](../guide/divisions-and-groups.md)).
5. **Skupiny**: for each started division, **Zamknúť skupiny**. The matches go into the table queues.
6. **Nastavenie**: **Spustiť turnaj** ([admin-lifecycle.md](../guide/admin-lifecycle.md)).
7. Check: **Živá réžia** (`/admin/control`) shows matches **NASLEDUJE** on the tables.

If a step is refused, the guide page linked in it lists the messages.

### 2.3 Make the staging database empty

*Not tried yet on staging. Tried locally with plain `psql` on 18 December.* This sets the old database aside
under a new name and makes an empty one; nothing is deleted. Staging is down for a few minutes. **Staging only:
check the prompt and the helper before each command.**

1. On the staging VM, define the `dc` helper ([server-setup 8.2](server-setup.md#82-helper-for-the-checks)) with
   `<stack>` = `staging` and the SHA staging runs.
2. Stop the app, so nothing is connected to the database:

   ```bash
   dc stop app
   ```

3. Set the database aside and create an empty one:

   ```bash
   dc exec postgres psql -U tournaments -d postgres -c "ALTER DATABASE tournaments RENAME TO tournaments_rehearsal_<yyyymmdd>" -c "CREATE DATABASE tournaments"
   ```

   You should see `ALTER DATABASE` and `CREATE DATABASE`.
4. Deploy the same SHA ([deploy-and-rollback 2](deploy-and-rollback.md#2-deploy-the-first-one-goes-to-staging-227)).
   The migration creates the tables, `unaccent` and `sk_sk_icu` in the empty database, and the app starts.
5. Check [deploy-and-rollback 3](deploy-and-rollback.md#3-is-the-deploy-healthy): `/health` answers `200`.
   The admins sign in again (their accounts are created at start, from the `.env`).

| You see | What to do |
|---|---|
| `database "tournaments" is being accessed by other users` | Something is still connected (seen locally while the app ran). `dc ps -a`: stop `app`; close any tunnel of step 2.1; run step 3 again. Nothing was changed. |
| `database "tournaments_rehearsal_<yyyymmdd>" already exists` | Use another name, for example with a suffix `_2`. |
| `ALTER DATABASE` but then an error on `CREATE DATABASE` | There is no `tournaments` database now. Run `dc exec postgres psql -U tournaments -d postgres -c "CREATE DATABASE tournaments"`. To go back instead: `... -c "ALTER DATABASE tournaments_rehearsal_<yyyymmdd> RENAME TO tournaments"` and `dc start app`. |
| The deploy fails | Read the deploy script's message in [deploy-and-rollback 2.2](deploy-and-rollback.md#22-deploy). |

The set-aside databases stay on the staging VM. They hold synthetic data only, as long as nobody typed a real
person's details into staging. Removing them is not part of this page.

---

## 3. Load test on staging (#407, LIV-010)

*Not tried yet on staging.* Needs a fresh staging database seeded by way A ([2.1](#21-way-a-an-empty-staging-database-and-the-load-seed); after an earlier run or rehearsal, first [2.3](#23-make-the-staging-database-empty)) and staging healthy. Run it from a machine **outside
the venue network**, with a wired or stable connection.

1. Check the shell (1.3) and set `REFEREE_PIN` ([Your machine](#your-machine)).
2. A short run first (20 viewers, 2 referees, 60 seconds):

   ```bash
   LOAD_BASE_URL=https://<staging-host> pnpm load run --smoke --label staging-smoke-<date>
   ```

   Pass: the report starts with `**PASS**` and the command exits `0`. Locally the smoke run showed
   `load: 20 of 20 viewers connected`, then `LIV-010: no failed taps | pass | 0 failed of 111`.
3. The full run, about 16 minutes (30 s ramp-up, 15 minutes of taps, 10 s for the last events):

   ```bash
   LOAD_BASE_URL=https://<staging-host> pnpm load run --label staging-<date> --out load/results/staging-<date>.md
   ```

   You see `load: 250 of 250 viewers connected`, `load: 10 referees tapping about 2 per second for 900 s`, a
   progress line every minute, the report, and `load: report written to load/results/staging-<date>.md`.
4. Read the result with [`load/README.md`, Reading the result](../../load/README.md#reading-the-result).
5. Keep it (LIV-010 item 2). The `.md` and `.json` hold counts and timings only. Before you commit, check that
   neither holds the host name: `grep -c '<staging-host>' load/results/staging-<date>.*` shows `0` for both.

   ```bash
   git checkout -b chore/407-staging-load-result origin/main
   git add load/results/staging-<date>.md load/results/staging-<date>.json
   git commit -m "chore(infra): add the staging load test result" -m "Refs #407"
   git push -u origin chore/407-staging-load-result
   ```

   Open a pull request with `Closes #407` and merge it yourself.

### Pass or fail

- [ ] The full run's report starts with `**PASS**` and the command exited `0`.
- [ ] `LIV-010: no failed taps` is `pass` (`failed 0`).
- [ ] `LIV-008: 95% of score events reach a subscribed screen within 2000 ms` is `pass`.
- [ ] `load generator event-loop lag p99` is not in the hundreds of milliseconds; otherwise the machine running
      the test was the bottleneck, not the app. Run it again from a stronger machine (locally it was `22 ms`).
- [ ] Staging's `/health` still answers `200` after the run.
- [ ] The result is merged in `load/results/`.

### When it fails

| You see | What to do |
|---|---|
| `PLT-011 AC3: Refusing to run load test ...` | `NODE_ENV` is `production` in this shell, or the address contains `prod`. Nothing was sent. `unset NODE_ENV`; check the address is staging. |
| `load: LOAD_BASE_URL must be the app address, ...` | Set it with `https://`, without `/api`. |
| `load: REFEREE_PIN is not set` | Step 1. |
| `load: referee sign-in refused (HTTP 401)` | Wrong PIN: use the PIN you gave the seed. `HTTP 429`: too many wrong PINs from this machine; wait 10 minutes. |
| `load: the tournament has no tables; ...` | Section 2 is not done, or all tables are out of service. |
| Failed taps `HTTP 429`, or many viewers fail to connect | The Cloudflare rate limit counts the whole test as one address ([server-setup 9](server-setup.md#step-9-edge-rate-limits-94)). Look at **Security events** in Cloudflare. If the rule blocked the test, the venue may hit it too: note it in #407 and decide the limit before changing it. |
| Failed taps `HTTP 409` or `no answer` | A real failure of LIV-010. Keep the report, file an issue with the report's counts (no host, no PIN), and do not commit it as the passing result. |
| `missed` deliveries or a p95 over 2000 ms | A real failure of LIV-008. Same as above. Check `dc logs --tail 100 app` on the VM and `/health`. |
| The run stops early with an error name only (`load failed: ...`) | The script hides messages that could carry an address. Run the smoke run again; check staging's `/health`. |

The matches the referees were playing stay in play. A next run on the same database resumes them; the dress
rehearsal can follow on the same tournament, or clear staging first (section 6).

---

## 4. Dress rehearsal on staging (#433, PLT-011 item 2)

*Not tried yet on staging.* Auto-play itself: [rehearsal-auto-play.md](../guide/rehearsal-auto-play.md). Needs
the candidate SHA on staging, `/health` `200`, and section 2 done. Have three screens: a laptop with the console,
a big screen with the TV page, and a phone.

1. Open `https://<staging-host>/tv` full screen on the big screen
   ([tv-mode.md](../guide/tv-mode.md)), `https://<staging-host>/admin/control` on the laptop, and the public
   site `https://<staging-host>/` on the phone.
2. Start auto-play with one referee per table, following new matches:

   ```bash
   pnpm auto-play -- --base-url https://<staging-host> --referees 10 --follow
   ```

   You should see `auto-play: signed in; seed <n>, 10 referee(s)`, then lines such as
   `auto-play: referee 1 started match e8e62537` and `auto-play: referee 1 finished match e8e62537 2:0`
   (tried locally). Note the seed: the same seed on the same seeded tournament plays the same scores.
3. Watch for 15 minutes: scores move on the TV and the phone within about 2 seconds of the console; finished
   matches leave the tables; the next match is called; the standings fill on **Skupiny** and on the TV page.
4. Rehearse by hand on the phone while auto-play runs: open `https://<staging-host>/referee`, sign in, take
   one match over with **Prevziať zápas**. Auto-play prints `left match … MATCH_LOCKED` and leaves it. Score it
   to the end, with one **Späť** and one **Time-out**.
5. When a division's group matches are done, confirm its bracket on **Pavúk**
   ([playoffs.md](../guide/playoffs.md)). Auto-play, still following, plays the bracket.
6. When the final and the third-place match are decided, **Dokončiť kategóriu**, then on **Export** download
   **Umiestnenia CSV**, **Výsledky PDF** and open **Tlačiť diplomy** ([exports-and-diplomas.md](../guide/exports-and-diplomas.md)).
7. Stop auto-play with Ctrl+C. It prints `auto-play: stopping after the current request` and a `done` line.
8. File every problem as its own GitHub issue: what you did, what you saw, the time, the match id from the
   auto-play line. No host name, PIN or screenshot of the console with the address bar.

### Pass or fail

- [ ] Auto-play ran without stopping on an error until the bracket was played.
- [ ] Every point appeared on the TV and the phone, by eye within about 2 seconds.
- [ ] The TV rotated: tables, then **Tabuľky skupín**, then **Pavúk play-off** once a bracket exists.
- [ ] The hand-scored match (takeover, undo, time-out) finished and counted once.
- [ ] Each division reached **Dokončená**; places 1 to 4 are right for the scores played.
- [ ] The CSV opens in Excel with diacritics; the results PDF and three diplomas print on A4.
- [ ] `/health` answered `200` at the end. Every problem is an issue.

### When it fails

| You see | What to do |
|---|---|
| `auto-play: referee sign-in refused (HTTP 401)` | Wrong PIN (tried locally with a wrong PIN). `HTTP 429`: wait 10 minutes. |
| `the referee session ended (HTTP 401)` | The PIN was changed meanwhile. Run again with the new PIN. |
| `PLT-011 AC3: Refusing to run auto-play ...` | See 1.3. **Never** add `--allow-prod`. |
| `auto-play: could not reach https://<staging-host> (...)` | Check `/health` from the browser and the address you typed. |
| It stops after a minute with nothing to play | Without `--follow` it stops when the list is empty. The bracket is not confirmed yet: step 5. |
| The TV or the phone stops moving while the console moves | A live system failure: note the time, keep the page open, check `BEZ SPOJENIA` on the TV, file an issue. |

---

## 5. Venue rehearsal on 28 December (#275, PLT-010 item 1)

*Not tried yet.* Scoring is rehearsed **on staging**, never on production: production then holds the real
registrations. On production you only open pages. Staging and production run the freeze SHA.

**Bring:** a real iPhone (current iOS, Safari) and an Android phone (Chrome), the laptop with the repository
(section [Your machine](#your-machine)), the venue TV's cable, a phone that can share mobile data.

**The day before:** section 2 on staging; `/health` `200` on both stacks.

1. **TV.** Connect the venue TV. Open `https://<staging-host>/tv` in a plain browser, full screen (F11). Check
   from the back of the hall that names and scores are readable and the contrast is high.
2. **Venue Wi-Fi.** On each phone, on the venue Wi-Fi, open `https://<staging-host>/` and
   `https://<staging-host>/health`. The page loads; `/health` shows an answer, not an error page. Note the
   Wi-Fi name and whether it needs a login page.
3. **Mobile network.** Turn Wi-Fi off on the phones and do step 2 again.
4. **iPhone referee flow.** On the iPhone in Safari, no install: `https://<staging-host>/referee`, the PIN, pick a
   match, type a name, **Začať zápas**, tap points for both players, **Späť** once, **Time-out** once, confirm a
   set, confirm the match ([referee-scoring.md](../guide/referee-scoring.md)). Watch the TV follow each point.
5. **Offline taps.** During a match on the iPhone, turn on flight mode, tap three points
   (**Offline · bez synchronizácie**), turn it off. The points arrive once, in order, and the TV shows them.
6. **Takeover.** Start a match on the Android phone, then take it over on the iPhone with **Prevziať zápas**.
7. **Load from the venue.** On the laptop, on the venue Wi-Fi, run auto-play on the other tables:

   ```bash
   pnpm auto-play -- --base-url https://<staging-host> --referees 8 --follow
   ```

   Watch the TV and the phones for 10 minutes while you score by hand.
8. **Home screen.** On the iPhone, **Share**, **Add to Home Screen**; open the app from the icon.
9. **Production, pages only.** On the TV and a phone, on the venue Wi-Fi, open `https://<production-host>/tv` and
   `https://<production-host>/`. Do not sign in as a referee and do not tap. From the laptop:
   `curl -s -o /dev/null -w '%{http_code}\n' https://<production-host>/health` shows `200`.
10. Stop auto-play (Ctrl+C). Clear staging (section 6). File every problem as an issue.

### Pass or fail

- [ ] The TV page is readable from the back of the hall and rotates (PLT-010 item 3, DSH-007).
- [ ] Both phones load the site on the venue Wi-Fi **and** on the mobile network (PLT-010 item 1).
- [ ] The whole referee flow works on the iPhone in Safari without installing (PLT-010 item 1).
- [ ] The same on the Android phone in Chrome.
- [ ] Offline taps arrive once and in order after flight mode.
- [ ] The takeover works between the two phones.
- [ ] With auto-play on the venue network, the TV and the phones keep up, by eye within about 2 seconds.
- [ ] Production's pages and `/health` answer from the venue.

### When it fails

| You see | What to do |
|---|---|
| The venue Wi-Fi needs a login page or blocks the site | Ask the venue for an open network for the day, or plan the mobile network; note it in #275. |
| Pages load on mobile data but not on Wi-Fi | The venue network filters the site. Same as above. |
| One address for everyone and `HTTP 429` on registration | The registration limit per address. Leave `REGISTRATION_RATE_LIMIT` empty ([server-setup 7](server-setup.md#variables)); check the Cloudflare rule ([server-setup 9](server-setup.md#step-9-edge-rate-limits-94)). |
| Something fails only on the iPhone | File an issue with the iOS version and the screen; it blocks the event (PLT-010 item 1). |
| After the freeze, a fix is needed | No migration after 27 December ([deploy-and-rollback 6](deploy-and-rollback.md#6-the-freeze-27-december)). |

---

## 6. Clear the rehearsal data from staging

After the load test, after the dress rehearsal, and after the venue rehearsal. *Not tried yet on staging.*

1. Stop every auto-play and load test run (Ctrl+C) and close any tunnel of 2.1.
2. Make the staging database empty with [step 2.3](#23-make-the-staging-database-empty).
3. Keep the load test result only in `load/results/` (section 3). Delete on your machine the player list and any
   exported file: `rm ~/rehearsal-players.csv` and the CSV and PDF files you downloaded from staging.
4. `unset REFEREE_PIN DATABASE_URL PGPASS LOAD_BASE_URL AUTO_PLAY_BASE_URL`.

### Pass or fail

- [ ] `https://<staging-host>/` shows no tournament data; the admins sign in to an empty setup.
- [ ] `/health` answers `200`.
- [ ] Nothing of the rehearsal is left on your machine but the committed result.

Production is never cleared this way. Deleting a real player's data is only PRV-003 and PRV-004
([admin-delete-player.md](../guide/admin-delete-player.md)).

---

## Known problems

Remove a row when its issue is merged.

| What you will see or risk | Where | Issue |
|---|---|---|
| The production guard matches text (`prod`), not a list of allowed hosts; a production host without `prod` in its name passes it (1.2). Decided 18 December 2026: allow only listed hosts. | `apps/server/src/lib/prod-guard.ts` | to be filed |
| The load test's refusal message mentions `--allow-prod`, which `pnpm load run` does not accept. | `apps/server/src/lib/prod-guard.ts`, `load/cli.ts` | none yet |
| `pnpm seed` overwrites an existing tournament's name, date, venue and settings, and makes no players or tables. Decided 18 December 2026: it refuses a database that already holds a tournament. | `apps/server/src/modules/tournament/seed.ts` | to be filed |
| There is no reset of a tournament in the console; emptying staging needs the VM (2.3). | — | none yet |
