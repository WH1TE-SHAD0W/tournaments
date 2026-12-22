# Load test (LIV-010, LIV-008)

`pnpm load` runs the event-day load against a running app: 250 viewers (the TV and phones) following the tables over
the public WebSocket, and 10 referees tapping about 1 to 3 points per second in total, for 15 minutes. It reports the
95th percentile of the delay from a tap's request to its score event on each subscribed screen (LIV-008: at most
2 seconds) and the failed taps (LIV-010: none), with pass or fail.

The requirements are met only by the owner's run on staging (#407). Full instructions, the options and how to read the
result are in [`load/README.md`](../../load/README.md); in short:

```bash
DATABASE_URL=<database-url> REFEREE_PIN=<pin> pnpm load seed --tables 10      # a fresh database only
LOAD_BASE_URL=http://localhost:3000 REFEREE_PIN=<pin> pnpm load run --smoke      # 20 viewers, 2 referees, 60 s
ALLOW_SEED=1 LOAD_BASE_URL=https://<staging-host> REFEREE_PIN=<pin> pnpm load run --tournament <tournament-id> --out load/results/staging-<date>.md
```

- The seed writes a running tournament with 10 tables and 64 synthetic players (`docs/05-slovak.md` names) in locked
  groups; it refuses a database that already holds a tournament and refuses production.
- The PIN and the address come only from `REFEREE_PIN` and `LOAD_BASE_URL`; the script never prints them, and the
  report holds counts and timings only. Production is refused.
- `--tournament <id>` loads one tournament: the id is the part after `/admin/t/` in the console's address. Give it
  whenever the server holds more than one tournament (#1328); without it the unscoped addresses serve the default
  tournament.
- Keep the staging result in `load/results/` (LIV-010 item 2).
