# Load test (LIV-010, LIV-008)

The load test for the event day: **250 viewers** (the TV and phones) following the tables live, and **10 referees**
tapping about **1 to 3 points per second** in total, for **15 minutes**. It measures every tap's delay from the
referee's request to the score event arriving on each subscribed screen, and reports the 95th percentile and the
failed taps with pass or fail:

| Check | Passes when |
|---|---|
| LIV-010 item 1 | no failed taps (every tap answered `200`) |
| LIV-008 item 1 | the 95th percentile of all deliveries (one score event on one subscribed screen) is at most **2000 ms** |

LIV-010 and LIV-008 are met only by a run **on staging** (#407, the owner's job). The results in `results/` named
`local-…` come from a developer machine and prove the script works, not the requirements.

## What it does
- **Viewers** load the public pages they would show (`/api/public/tournament`, `/api/public/tables`, a table's
  snapshot), open the public WebSocket `/ws` and subscribe (LIV-004). 10 % act as the **TV** and follow every table;
  the rest are **phones** that follow one or two tables, reload the table after a refresh event, and now and then hide
  their tab (close the socket for 3 to 20 s) and come back, subscribing and reloading again.
- **Referees** sign in once with the shared PIN and play like the phones at the tables: each takes the match a free
  table has called (or the head of its queue), starts it, taps points at a steady random pace, confirms each finished
  set and finishes the match, through the real referee endpoints only.
- **Delay**: for each applied tap the runner notes when the request was sent and which screens followed the table at
  that moment; a screen's delay is the arrival time of the matching score event (same match, set and score). A screen
  that stayed connected and never got the event counts as missed (slower than any limit); a phone that hid its tab
  after the tap is left out.
- It prints and writes ids and counts only: never the address, the PIN, the session cookie or a player's name.

Files: `cli.ts` (command line), `run.ts` (viewers and referees), `report.ts` (percentiles, pass or fail; unit tests
in `report.test.ts`), `seed.ts` (a prepared tournament).

## 1. A prepared tournament
The referees need matches in the table queues. Either prepare a tournament in the admin console (groups locked,
tables set up), or seed a **fresh, empty** database:

```bash
DATABASE_URL=<database-url> REFEREE_PIN=<pin> pnpm load seed --tables 10
```

It writes a running tournament with the referee PIN (as a hash), 10 tables (labelled `1` … `10`, as the Nastavenie
table buttons do, TAB-001), two divisions of 32 synthetic players (the sample names of `docs/05-slovak.md`) in locked groups of four, and 96 matches dealt into the
table queues. It refuses a database that already holds a tournament (it never changes or deletes data) and refuses
production. 96 matches last well over 15 minutes at 2 taps per second.

## 2. Run it locally
Against `pnpm dev` (or the Docker Compose stack) on your own machine, after `pnpm db:up`,
`pnpm --filter server db:migrate` and the seed above:

```bash
LOAD_BASE_URL=http://localhost:3000 REFEREE_PIN=<pin> pnpm load run --smoke
```

`--smoke` is a short check (20 viewers, 2 referees, 60 s). The full run has no flag:

```bash
LOAD_BASE_URL=http://localhost:3000 REFEREE_PIN=<pin> pnpm load run --out load/results/local-<date>.md
```

In PowerShell: `$env:LOAD_BASE_URL = 'http://localhost:3000'; $env:REFEREE_PIN = '<pin>'; pnpm load run --smoke`.

## 3. Run it on staging (the owner, #407)
1. Prepare a tournament on staging in the admin console and set the referee PIN on the setup screen, or seed a fresh
   staging database (`DATABASE_URL` pointing at it, for example through an SSH tunnel). How the staging database is
   made fresh is the owner's call; the seed never deletes anything. Note the tournament's id: the part after
   `/admin/t/` in the console's address.
2. From a machine outside the venue network:

   ```bash
   ALLOW_SEED=1 LOAD_BASE_URL=https://<staging-host> REFEREE_PIN=<pin> pnpm load run --tournament <tournament-id> --smoke
   ALLOW_SEED=1 LOAD_BASE_URL=https://<staging-host> REFEREE_PIN=<pin> pnpm load run --tournament <tournament-id> --label staging-<date> --out load/results/staging-<date>.md
   ```

   With more than one tournament on the server, always give `--tournament`: every call then goes to that
   tournament's addresses (`/api/public/t/<id>/…`, `/api/referee/t/<id>/…`, `/ws?tournament=<id>`, #1328). Without
   it the load test uses the unscoped addresses, which serve the server's default tournament.

3. Commit the `.md` and `.json` it writes in `load/results/` (LIV-010 item 2: the last result is kept here). They hold
   counts and timings only. Never commit the host, the PIN or `.env`.

The PIN and the address are read only from `REFEREE_PIN` and `LOAD_BASE_URL`, never from arguments, and never
printed. A target that names production (or `NODE_ENV=production`) is refused, with no flag to allow it.

## Options (`pnpm load run`)
| Option | Default | What it does |
|---|---|---|
| `--viewers <n>` | 250 | viewers |
| `--tv-share <0..1>` | 0.1 | share of the viewers that act as the TV (every table) |
| `--referees <n>` | 10 | referees, one device each |
| `--duration <s>` | 900 | how long the referees tap |
| `--taps-per-second <n>` | 2 | taps per second of all referees together |
| `--ramp-up <s>` | 30 | the viewers connect over this time before the referees start |
| `--hide-every <s>` | 180 | a phone hides its tab about once in this time; `0` never |
| `--grace-ms <ms>` | 10000 | wait for the last events after the referees stop |
| `--label <text>` | `LIV-010` | the run's name in the report |
| `--tournament <id>` | – | load this tournament (the id in `/admin/t/<id>`); without it, the unscoped addresses |
| `--out <file.md>` | – | also write the report there, and the same name with `.json` |
| `--smoke` | – | 20 viewers, 2 referees, 60 s, 5 s ramp-up |

Exit code `0` when every check passed, `1` when one failed, `2` for a usage error.

## Reading the result
- `failed` taps are listed by HTTP status (`HTTP 409`, `no answer` after retries). Any is a fail (LIV-010).
- `missed` deliveries: a screen that followed the table and stayed connected never got the event.
- `p95 of each tap's slowest screen`: the same check counted per event instead of per screen, for information.
- `load generator event-loop lag p99`: if this is large (hundreds of ms), the machine running the test was the
  bottleneck, not the app; run it from a stronger machine.
- When the referees stop, the matches they were playing stay in play; the next run on the same database resumes
  them (the device names are stable).

## Unit tests
```bash
pnpm exec vitest run --dir load
```
