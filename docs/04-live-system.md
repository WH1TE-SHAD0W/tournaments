# Live system

> Background and design, imported from the 14 December 2026 hand-over. The testable requirements are in `docs/specs/`: `live.md` (LIV) and `scoring.md` (SCO). Where this page and a spec differ, the spec decides (ADR 0002).


Postgres is the single source of truth for live play. There is no separate queue service and no Redis (LIV-009).

## Flow of a tap
A tap goes from the phone through Cloudflare to the app server. The server, in one transaction, updates the match's `LiveMatchState` row and issues `NOTIFY` on that table's channel with the table's next sequence number. If the transaction rolls back, no event goes out and the sequence number does not move (LIV-001 AC1, AC2). The server listens (`LISTEN`) and pushes the event over WebSockets to subscribed screens.

## Events
- Score events carry the table, its sequence number, the match id and the new score (LIV-002 AC1).
- All other events (match started or finished, queue changed, table out of service, stage changes) carry a refresh signal that names what to reload; the screen reloads that data (LIV-002 AC2).
- Every queue change sends an event on each affected table's channel (LIV-002 AC3).

## Channels and subscriptions
One channel per table. A phone subscribes only to the tables on screen and disconnects when the browser tab is hidden; it resubscribes when the tab is visible again (LIV-004 AC2). TV mode and the Groups and Playoffs views subscribe to all tables, so a finished match refreshes standings and the bracket (LIV-004 AC3).

One buffet channel per tournament (`buffet_<tournamentId>`). Confirming or undoing a serving sends `NOTIFY` on it in the same transaction. The player's own page asks for its servings by sending its personal-link token in a socket message, and only that page gets `{type:"serving", latestServingAt}`; no table, TV or other socket ever does. While that subscription is down, the page checks every 5 seconds (LIV-011).

## Ordering, offline and resume
- Each tap carries match id, sequence number and device id. The server applies taps strictly in order, once. A tap that is out of order is answered with the current state and changes nothing. A repeated tap with the same request id is answered with the result it already had (LIV-003).
- A phone with a bad connection queues taps and replays them in order, with a visible "not synced" badge. If the admin edited the same match meanwhile, the phone shows a conflict warning and the server's state wins (SCO-013).
- A screen that reconnects loads its table's snapshot from `GET /api/public/tables/:id`, which carries the sequence number, and continues from the next one. It ignores events it has already seen; a gap in the numbers reloads that table (LIV-005 AC1, AC2). A referee device that drops out resumes from the live state (LIV-005 AC3).

## Lock and takeover
The locking device and expiry sit on the match and are set in one atomic update (SCO-003 AC2). The lock expires 2 minutes after the last tap or accepted action from the locking device (SCO-004 AC1). Another referee can take over a live lock after a confirmation screen; an expired lock needs none. The takeover moves the lock and is logged. The admin can always take over (SCO-004 AC2, AC3, Default).

## Timers
The server stamps each set's start and end. Screens calculate elapsed time from those timestamps, never from their own clocks (SCO-014).

## Fallback and scaling
If the WebSocket drops, the screen polls the same data every 3 seconds until it reconnects (LIV-006 AC1, AC2). `GET /health` answers `200` when the database answers, the image's migrations are applied and the `LISTEN` connection is up, and `503` otherwise, with no personal data (PLT-005 AC1, Default). The app server keeps no state of its own, so a second instance can run behind the tunnel and restarting one loses only its open connections (LIV-009).

## Persistence
Finishing a set writes its Game row (points, started at, ended at) and an audit entry. Finishing a match also writes the winner and status, moves the queue up and removes the `LiveMatchState` row. Each of these is one transaction, together with its events (LIV-007). The order of the points is held only in the live state, for undo, and is removed when the match finishes; no point history is kept (RUL-003 AC4, LIV-001 AC3).

## Later target
Cloudflare Workers: one Durable Object per table, Postgres reached through Hyperdrive. Keep the event shape the same so the move is a swap of the transport (LIV-002 AC4).

## Load
Design for 250 viewers and 10 referees tapping, about 1 to 3 events per second. Load test on staging; the script and its last result are kept in `load/` (LIV-010; how to run it: `load/README.md`, `docs/guide/load-test.md`). It reports the 95th percentile of the delay from a tap's request to its event on each subscribed screen (LIV-008) and the failed taps. The staging run is the owner's (#407).
