# Live system

> Background and design, imported from the 14 December 2026 hand-over. The testable requirements are in `docs/specs/`: `live.md` (LIV) and `scoring.md` (SCO). Where this page and a spec differ, the spec decides (ADR 0002).


Postgres is the single source of truth for live play. There is no separate queue service and no Redis.

## Flow of a tap
A tap goes from the phone through Cloudflare to the app server. The server, in one transaction, updates the match's `LiveMatchState` row and issues `NOTIFY` on that table's channel with a per-table sequence number. The event goes out only if the write commits. The server listens (`LISTEN`) and pushes the event over WebSockets to subscribed screens.

## Events
- Score events carry the new score.
- All other events (match started or finished, queue changed, table out of service, stage changes) carry only a refresh signal, and the screen reloads that data.
- Every queue change is an event on the affected tables' channels.

## Channels and subscriptions
One channel per table. A phone subscribes only to the tables on screen and disconnects when the browser tab is hidden. TV mode and the Groups and Playoffs views subscribe to all tables, so a finished match refreshes standings and the bracket.

## Ordering, offline and resume
- Each tap carries match id, sequence number and device id. The server applies taps strictly in order and answers an out-of-order tap with the current state.
- A phone with a bad connection queues taps and replays them in order, with a visible "not synced" badge and a conflict warning if the admin edited the same match.
- A screen that reconnects loads the current state from Postgres and continues from the next sequence number. A referee device that drops out resumes from the live state.

## Lock and takeover
The locking device and expiry sit on the match and are set in one atomic update. The lock expires after 2 minutes idle. Another referee can take over immediately after a confirmation screen; the takeover is logged. The admin can always take over.

## Timers
The server stamps each set's start and end. Screens calculate elapsed time from those timestamps, never from their own clocks.

## Fallback and scaling
If the WebSocket drops, the screen polls every 3 seconds until it reconnects. The app server keeps no state of its own, so a second instance can run behind the tunnel.

## Persistence
Finishing a set or a match writes the set and match rows, an audit entry and the queue move-up, then publishes the events. Individual points are not kept as history.

## Later target
Cloudflare Workers: one Durable Object per table, Postgres reached through Hyperdrive. Keep the event shape the same so the move is a swap of the transport.

## Load
Design for 250 viewers and 10 referees tapping, about 1 to 3 events per second. Load test on staging.
