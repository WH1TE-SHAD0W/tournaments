# Rehearsal auto-player (PLT-011 item 2)

`pnpm auto-play` plays matches the way the referees do, so the TV, the public standings and the bracket can be
watched end to end before the event (for example on staging, or at the 28 December rehearsal). It uses only the
real referee endpoints over HTTP, never the database: it signs in with the shared PIN, takes the match a table has
called (or the head of its queue), starts it, taps every point, confirms each finished set and finishes the match.
Several "referees" play different tables at the same time.

## Before you run it
- The tournament must be in play: players in a division, groups locked, tables set up, so the matches are dealt
  into the table queues. The auto-player plays what the referee match list shows and nothing else.
- Set the referee PIN on the setup screen and give it to the script in `REFEREE_PIN`. The PIN is never a
  command-line argument (it would land in the shell history), and the script never prints it.
- Production is refused (PLT-011 AC3): the script stops before it sends anything unless the address is on
  `localhost`, `127.0.0.1` or `::1`, or `ALLOW_SEED=1` is set (a staging run: `ALLOW_SEED=1 pnpm auto-play -- …`);
  `NODE_ENV=production` is always refused. Only `--allow-prod` overrides it. Never use that flag on the event day.

## Run it
```bash
REFEREE_PIN=123456 pnpm auto-play -- --base-url http://localhost:3000 --seed 7
```
In PowerShell: `$env:REFEREE_PIN = '123456'; pnpm auto-play -- --seed 7`.

Options:

| Option | What it does | Default |
|---|---|---|
| `--base-url <url>` | the app's address (without `/api`) | `AUTO_PLAY_BASE_URL`, else `http://localhost:3000` |
| `--seed <n>` | RNG seed: the same seed on the same seeded tournament plays the same scores | random, printed at the start |
| `--tap-delay-ms <ms>` | pause between two taps | 400 |
| `--match-delay-ms <ms>` | pause after a match before the next | 2000 |
| `--poll-ms <ms>` | pause before reading the match list again | 2000 |
| `--referees <n>` | referees (devices) playing at once; use the number of tables | 2 |
| `--max-matches <n>` | stop after this many finished matches | no limit |
| `--follow` | keep waiting for new matches, e.g. the bracket once the admin confirms it; stop with Ctrl+C | off |
| `--idle-exit-ms <ms>` | stop when nothing moved for this long (without `--follow`) | 60000 |
| `--allow-prod` | allow a production target | off |

Without `--follow` it stops once the list is empty. To play the bracket, confirm it in the admin console and run
the command again, or leave it running with `--follow`.

## What you see
- Progress lines with match ids and set results only, for example `referee 1 finished match 5e4341ec 2:1`; never
  names, the PIN or the session cookie.
- On the TV and the public site: live scores, finished matches, the standings filling, the bracket advancing.
- Each match it plays has the typed referee name `Auto rozhodca` in the audit log.

## If it stops or refuses
- `referee sign-in refused (HTTP 401)`: the PIN is wrong. `HTTP 429`: too many wrong PINs from this device; wait
  10 minutes.
- `the referee session ended (HTTP 401)`: the PIN was changed meanwhile; run it again with the new PIN.
- A start the server refuses (a player still busy at another table) is skipped and tried again later.
- A match taken over by another phone or changed by an admin is left alone (`left match … MATCH_LOCKED`).
- Ctrl+C stops after the current request. The match it was playing stays in play; the next run (with the same
  default device names) resumes it from the server's score.
