# Spec: live system

- **Module:** live state, events and WebSocket delivery; `apps/server/src/lib/events`, `apps/server/src/modules/live`, `apps/web/src/lib/live` · **Prefix:** LIV · **Epic:** #21, #37
- **Intent:** `context.md` §3, §7 · **ADRs:** 0004, 0006 · **Design:** `docs/04-live-system.md`

## Purpose
Every tap reaches the TV and phones within about 2 seconds, and a score is never shown that was not
saved. Postgres is the only store; events leave with `NOTIFY` in the write's transaction.

## Requirements

### LIV-001 A tap is one transaction that writes the live state and sends the event
- **Status:** implemented
- **Delivered by:** #340 (`applyTap` in `apps/server/src/modules/scoring/tap.ts`); the timeout player of item 1 by #1152 (`timeout_player`, written with the timeout in the same transaction, `timeout.ts`)
- **Acceptance:**
  1. A tap updates the match's single `LiveMatchState` row (current set, points, first server,
     timeout end, the player whose timeout runs (SCO-009 item 8), last tap sequence number) and, in
     the same transaction, issues `NOTIFY` on that table's channel with the table's next sequence
     number.
  2. If the transaction rolls back, no event is sent and the table's sequence number does not move.
  3. Individual points are not stored anywhere else.
- **History:** 2026-12-14: imported from `docs/04-live-system.md`.
  2026-12-18: owner's answer on #1086: the live state also holds the player whose timeout runs
  (`timeout_player`, SCO-009 item 8). Item 1 changed; status back to accepted.
  2026-12-18: the timeout player of item 1 implemented by #1152.

### LIV-002 Event shapes
- **Status:** accepted
- **Delivered by:** item 5 (every event carries `tournament`, read with the table's sequence bump in `apps/server/src/lib/events.ts`; test `apps/server/src/lib/events.test.ts`): #1028; the rest waits for its issue
- **Acceptance:**
  1. A score event carries the table, its sequence number, the match id and the new score (sets,
     current set points, server, timeout end).
  2. Every other change (match started or finished, queue changed, table out of service, stage
     changed) sends a refresh event naming what to reload; the screen reloads that data.
  3. Every queue change sends an event on each affected table's channel.
  4. The event shape is documented in `docs/architecture.md` and stays the same when the transport
     changes (ADR 0004).
  5. Every event names the tournament it belongs to.
- **History:** 2026-12-14: imported from `docs/04-live-system.md`. 2026-12-18: owner's decision (multi-tournament platform): item 5
  added. 2026-12-18: item 5 delivered by #1028.

### LIV-003 Taps are applied strictly in order, once
- **Status:** implemented
- **Delivered by:** items 1, 2 and 4 by #340 and #381 (`applyTap` in `apps/server/src/modules/scoring/tap.ts`, the lock check in `live-guard.ts`); item 3 by #362 (the reply is stored in the tap's own transaction, `runStoredMatchMutation` in `match-version.ts`)
- **Acceptance:**
  1. Each tap carries the match id, a per-match sequence number and the device id.
  2. The server applies a tap only if its sequence number is the next one for that match; an
     out-of-order tap is answered with the current state (`409`) and changes nothing.
  3. A repeated tap (same request id) is answered with the result it already had and is not applied
     twice.
  4. A tap from a device that does not hold the lock is refused with the current state (SCO-004).
- **History:** 2026-12-14: imported from `docs/04-live-system.md` and `docs/03-data-and-api.md`.

### LIV-004 Screens subscribe only to what they show
- **Status:** accepted
- **Delivered by:** server side of item 1 (the `/ws` hub, one LISTEN channel per table): #255; the browser side of items 2 and 3 (one shared socket per tab, the tables on screen, all tables; `apps/web/src/lib/live`): #281 and #296; item 2 (a hidden tab disconnects, a visible one subscribes again and loads the snapshot before events) proven by #294; item 4 (server side: a socket opened as `/ws?tournament=<id>` follows only that tournament's tables and events; `apps/server/src/modules/live/hub.ts`, test `apps/server/src/modules/live/__tests__/hub.test.ts`): #1028; the screens that use it (dashboard, TV, Groups, Playoffs) wait for their issues
- **Default:** (settled by default, 2026-12-17) one instance accepts 2000 sockets and 800 per address (a venue sits behind one address and 260 sockets are normal); a socket follows at most 32 tables; client messages are at most 512 bytes, 60 per 10 s, and 5 bad ones close the socket (1008); pings every 25 s (Cloudflare Tunnel idles out at about 100 s), a socket that misses a pong or holds more than 64 KiB unsent is cut off (browsers see close code 1006); a browser Origin other than `APP_ORIGIN` is refused (a request without Origin is allowed); after the LISTEN connection came back (or the first database connection came up while screens were waiting) every socket gets `{"type":"resync"}` and reloads its tables; the server listens permanently on the real tables only (list read at start, every 15 s and, at most every 2 s, when an unknown id is named), a screen gets `subscribed` only once that channel is active, a well-formed id that is no table gets `INVALID_TABLE` only after a table read that started after the request succeeded; while such a read is throttled (at most one per 2 s) or failed the answer is `UNAVAILABLE` (retry with backoff); error frames name the `table` when the id was read and well formed (`INVALID_TABLE`, `UNAVAILABLE`, `TOO_MANY_SUBSCRIPTIONS`, and a `RATE_LIMITED` from the queue), and errors raised before the id is read name no table (`BAD_MESSAGE`, `UNKNOWN_ACTION`, `MESSAGE_TOO_LARGE`, a `RATE_LIMITED` from the message window); a malformed id is a bad message (`INVALID_TABLE` with no `table`, counted towards the 1008 close); a subscribe to a table already followed is answered `UNAVAILABLE` while the LISTEN connection is down; a socket may queue at most 60 messages (subscribe and unsubscribe alike) and more are refused with `RATE_LIMITED`; when a table is deleted its followers get `{"type":"unsubscribed","table":"<id>"}` and stop following it. Item 4 (settled by default, 2026-12-18, #1028): a screen names its tournament in the socket URL, `/ws?tournament=<id>`; a malformed id is refused at the handshake (`400`); a socket opened without it may follow any table, so the screens not yet moved under `/t/<id>/` keep working.
- **Acceptance:**
  1. There is one channel per table.
  2. A phone subscribes only to the tables on its screen and disconnects when the browser tab is
     hidden; it resubscribes when the tab is visible again.
  3. TV mode and the Groups and Playoffs views subscribe to all tables, so a finished match refreshes
     standings and the bracket.
  4. Channels are scoped per tournament: a table belongs to one tournament, so its channel and its
     per-table sequence numbers (LIV-001) stay as they are. "All tables" in item 3 means all tables of
     the screen's tournament; a screen subscribing to a table of another tournament is refused
     (`INVALID_TABLE`), and no event of one tournament reaches another tournament's screens.
- **History:** 2026-12-14: imported from `docs/04-live-system.md`. 2026-12-17: Default settled by default (#255). 2026-12-17: Default changed by #280: a subscribe to a table already followed is answered `UNAVAILABLE` while the LISTEN connection is down, and a refused LISTEN of a valid channel is retried with backoff, not skipped.
  2026-12-18: owner's decision (multi-tournament platform): item 4 added (channels scoped per tournament, per-table
  sequence numbers kept). 2026-12-18: item 4's socket parameter settled by default (#1028).

### LIV-005 Reconnecting screens catch up from Postgres
- **Status:** implemented
- **Delivered by:** item 1 (table snapshot with its sequence number, `GET /api/public/tables/:id`, and its loader in `apps/web/src/lib/live/snapshot-loader.ts`, configured in `main.tsx`): #209; item 2 (a table is loaded only after `subscribed`, its seq is kept, a gap or a resync reloads it, a dead socket is found) in `apps/web/src/lib/live` (#281); item 1 (browser side: old events ignored, the next one applied after a reconnect) proven by #294 and #295; item 3 (the referee device) by #420 (the list is read again after a reconnect, `use-timeout.ts` resumes a running timeout from the list); tests: `scoring-resume.test.tsx`, `referee-list-timeout.test.ts` (the list carries the timeout end), `e2e/referee-resume.spec.ts`
- **Acceptance:**
  1. A screen that reconnects loads the current state from Postgres and continues from the next
     sequence number; it ignores events with a sequence number it has already seen.
  2. A screen that sees a gap in a table's sequence numbers reloads that table's state.
  3. A referee device that drops out resumes from the live state.
- **Default:** The server shares one read of a table's state between viewers: a request that
  arrives while that read runs gets it, and a finished answer is reused for at most 1 second
  (counted from when its read started). A screen that reloads after a gap compares the sequence
  number in the answer with the event that made it reload and asks again if it is still behind.
- **History:** 2026-12-14: imported from `docs/04-live-system.md`. Item 2 settled by default.
  2026-12-17: sharing and the 1-second limit settled by default. 2026-12-18: item 3 delivered by #420.

### LIV-006 Polling fallback
- **Status:** implemented
- **Delivered by:** items 1 and 2 for the shared live client (`apps/web/src/lib/live`: the watched tables loaded again every 3 s while the socket is down, `useLiveDownPolling` for shared queries, stopped on reconnect, hidden tab or dispose): #318; item 3 by #360 (`apps/web/src/features/tv/TvScreen.tsx`: the TV keeps its last data and shows a "BEZ SPOJENIA" badge while the socket is down)
- **Acceptance:**
  1. While the WebSocket is down, the screen polls the same data every 3 seconds.
  2. When the WebSocket reconnects, polling stops.
  3. TV mode keeps showing the last data with a small offline badge while it has no connection.
- **History:** 2026-12-14: imported from `docs/04-live-system.md` and `docs/02-flows.md`.

### LIV-007 Finishing a set or match persists it before the events go out
- **Status:** implemented
- **Delivered by:** item 1 by #364 (`confirmSetForMatch` in `apps/server/src/modules/scoring/confirm-set.ts`); item 2 by #383 (`finishMatch` in `apps/server/src/modules/scoring/finish-match.ts`)
- **Acceptance:**
  1. Finishing a set writes its Game row (points, started at, ended at) and an audit entry in one
     transaction with its events.
  2. Finishing a match writes the match row (winner, status), the queue move-up and an audit entry,
     removes the `LiveMatchState` row, and sends the events, all in one transaction.
- **History:** 2026-12-14: imported from `docs/04-live-system.md`.

### LIV-008 Updates arrive within about 2 seconds
- **Status:** accepted
- **Delivered by:** the measurement (each tap's request to its score event on every subscribed screen, the 95th percentile and pass or fail) in `load/run.ts` and `load/report.ts` (#385); met only once the owner's staging run passes (#407)
- **Acceptance:**
  1. On staging under the LIV-010 load, 95% of score events reach a subscribed screen within 2 seconds
     of the tap's request.
- **History:** 2026-12-14: imported from Product Spec v0.3 §11. The 95th percentile settled by default.

### LIV-009 The app server keeps no state of its own
- **Status:** implemented
- **Delivered by:** items 1 and 2: #280 (two instances deliver every event; stopping one closes only its own sockets), #232 (the LISTEN side), and the screens' reconnect through LIV-005 items 1 and 2 (#209: a reconnecting screen loads the table's snapshot with its sequence number and continues from the next event)
- **Acceptance:**
  1. Two server instances against the same Postgres deliver every event to the screens connected to
     either instance.
  2. Restarting a server instance loses nothing but its open connections, which reconnect (LIV-005).
- **History:** 2026-12-14: imported from `docs/04-live-system.md`.

### LIV-010 Load: 250 viewers and 10 referees
- **Status:** accepted
- **Delivered by:** the script (`pnpm load`, `load/`) and its seed (#367); item 1 and the staging result of item 2 wait for the owner's staging run (#407)
- **Acceptance:**
  1. A load test on staging with 250 simulated viewers (TV and phone subscriptions) and 10 referees
     tapping (about 1 to 3 events per second) runs for 15 minutes with no failed taps and meets
     LIV-008.
  2. The load test script and its last result are in the repository (`load/`).
- **History:** 2026-12-14: imported from `docs/04-live-system.md`. Duration settled by default.

### LIV-011 The player's page learns of its own servings at once
- **Status:** implemented
- **Delivered by:** #1457 (`emitServing` in `apps/server/src/lib/events.ts`, `confirmRefreshment` and `undoRefreshment`
  in `apps/server/src/modules/buffet/service.ts`, `subscribeChannel` in `listener.ts`, `subscribe-player` in `hub.ts`
  and `findLivePlayer` in `service.ts` of `apps/server/src/modules/live/`; `followPlayer` in
  `apps/web/src/lib/live/client.ts`, `useLivePlayer` in `hooks.ts`, `PlayerPage.tsx`; tests `apps/server/src/modules/live/__tests__/serving-push.test.ts`,
  `apps/web/src/lib/live/player-subscription.test.ts`, `apps/web/src/features/player/__tests__/PlayerThanks.test.tsx`,
  `e2e/player-thanks.spec.ts`)
- **Acceptance:**
  1. **Event in the write's transaction** (owner, 22 Dec 2026). Confirming a serving (BUF-005) and undoing one
     (BUF-006) issue `NOTIFY` in the same transaction as the write, on one buffet channel per tournament. If the
     transaction rolls back, nothing is sent. The payload holds the player id and the serving time only; it stays on
     the server and is never sent to a browser as it is. Default: the channel is named like the table channels with
     the tournament id (for example `buffet_<tournamentId>`), and an undo's payload carries the player id and the
     time of the latest serving that remains, or null.
  2. **Subscribing by token in a message** (owner, 22 Dec 2026). The player page's socket (`/ws?tournament=<id>`,
     LIV-004 item 4) asks for its own servings by sending its personal-link token in a socket message, never in the
     URL: Default: `{"type":"subscribe-player","token":"<token>"}`. The server hashes the token (PRV), finds the
     player in that tournament and answers `{"type":"subscribed-player"}` once the tournament's buffet channel is
     listened on. An unknown token, one of another tournament, or a withdrawn or deleted player's token gets
     `{"type":"error","code":"INVALID_PLAYER"}` with no detail, and counts as a bad message towards LIV-004's 1008
     close. Default: a socket follows at most one player; a second `subscribe-player` replaces the first. The limits
     of LIV-004's Default (message size, rate, bad messages) apply. Default: on a socket opened without
     `?tournament=`, `subscribe-player` gets `INVALID_PLAYER`; such a page keeps the 5 s check. A page that got
     `INVALID_PLAYER` does not send `subscribe-player` again on that socket (so it never nears the 1008 close that
     would also end its table subscriptions) and silently keeps the 5 s check of SPN-009 item 4. The token never appears in a log, an error
     report or any socket frame the server sends, and the player id never appears in a socket frame, a log or an
     error report.
  3. **Only that player's events** (owner, 22 Dec 2026). The server forwards to a subscribed socket only the events
     of its own player, as `{"type":"serving","tournament":"<id>","latestServingAt":"<ISO time>"|null}`: the time of
     the player's latest serving after the confirm or the undo. It carries no name and no player id. No other socket,
     and no table or TV subscription, ever gets a serving event (PRV-001; SPN-009 item 2).
  4. On the page, a `serving` event acts exactly like a new answer's `latestServingAt` (SPN-010 items 6 and 8): a
     new serving opens the popup, an undo closes it. Default: after a reconnect or a `resync`, the page sends
     `subscribe-player` again and reads its personal-link answer once, so it misses nothing (LIV-005).
  5. Default: target, the popup shows within 1 second of the buffet's tap on the venue network; a test with a real
     Postgres and the WebKit check of #1457 show it before the next 5 s check could fire. While the socket or the
     player subscription is down, the page falls back to the 5 s check of SPN-009 item 4, so it is never slower than
     before.
  6. Default: the hub LISTENs on a tournament's buffet channel only while one of its sockets follows a player of
     that tournament, as with tables (LIV-004); two instances both deliver (LIV-009). The buffet page itself is
     unchanged (BUF-004).
- **History:** 2026-12-22: new, owner's change on #1453 (comment of 22 Dec 2026): the thank-you must appear at once
  when the buffet taps received (items 1 to 3, the fallback of item 5). The channel name, the message and event
  shapes, the error code, one player per socket, the resubscribe after a reconnect, the 1 s target, the
  LISTEN-on-demand, the socket without a tournament and no retry after `INVALID_PLAYER` settled by default,
  2026-12-22.
  2026-12-22: delivered by #1457.
