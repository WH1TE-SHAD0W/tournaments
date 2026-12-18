# Spec: referee scoring

- **Module:** the referee's phone app and the match-scoring endpoints; `apps/server/src/modules/scoring`, `apps/web/src/features/referee` · **Prefix:** SCO · **Epic:** #22, #23, #24, #25
- **Intent:** `context.md` §2, §4 item 5 · **ADRs:** 0006, 0007 · **Design:** `docs/02-flows.md` (Referee flow), `docs/04-live-system.md`

## Purpose
Referees sign in with one shared PIN, pick a match, type their name and score it by tapping large
panels, never by typing numbers. One device scores a match at a time; every change is audited.

## Requirements

### SCO-001 Referees sign in to one tournament with its shared PIN
- **Status:** accepted
- **Delivered by:** items 1, 2 by the earlier sign-in work (`auth.test.ts`); item 3 by #708 (counted per device); item 4 by the PIN screen; item 5 is the default settled on #708; item 6 by #1029 (server: a PIN, cookie, match list and refusal per tournament under `/api/referee/t/<id>`, `per-tournament-referee.test.ts`; the screens move with #1030). Status stays `accepted` until the PIN screen is checked on a phone
- **Acceptance:**
  1. A correct PIN gives the device a signed cookie valid for 12 hours that carries the tournament's
     PIN version.
  2. When the admin changes the PIN (ADM-004), the version increases and every referee cookie stops
     working at its next request (`401`, back to the PIN screen).
  3. After 5 wrong attempts from a device within 10 minutes, that device is refused (`429`) until the
     10 minutes from the first wrong attempt have passed. Attempts are counted in Postgres.
  4. The PIN screen asks for nothing else: no name, no account.
  5. Default: a device is told apart by its signed device cookie and by the device id the phone sends
     in the `X-Device-Id` header; a phone that has no cookie gets one at its first wrong answer, which
     counts for it but does not skip the line below (only a correct PIN earns that). The PIN version is
     part of what is counted, so a PIN change gives every device fresh tries. It also takes the proven
     cookie from every phone, so change the PIN before play starts, not during it. The shared venue address is
     never locked: after 100 tries in 10 minutes from one address, tries without a proven device cookie wait
     in a line, one at a time per address, each held 1.5 to 2 seconds, with at most 2 PIN checks at once in
     the server (a gate of their own, apart from the admin sign-in). A full line (20 waiting) or 10 seconds
     of waiting gives `503 SERVER_BUSY` with `Retry-After`, never a lock. Ten referees signing in together
     with the right PIN are not slowed, because 100 tries come first. A log line is written at the 101st and
     the 1000th try. Honest numbers for a client that drops both identities (one address, about 0.73 tries a second:
     100 free tries and about 340 queued per 10 minutes): finding a 4-digit PIN takes about 2 hours on average
     (4 at most); a 6-digit PIN about 8 days (16 at most); an 8-digit PIN about 2 years (4 at most). With
     100 addresses working together (about 18 tries a second, because the server-wide gate caps the queued
     ones and only 100 per address and window are free): about 5 minutes, 8 hours and 5 weeks. A 4-digit PIN is therefore no protection against a determined guesser; use 6 to 8 random
     digits (ADM-004 still allows 4 to 8).
  6. Each tournament has its own referee PIN and PIN version (ADM-004, set on the chosen tournament,
     ADM-011). A referee signs in to one tournament: the cookie names that tournament, the match list
     (SCO-002) shows only its matches, and a request about another tournament's match is refused
     (`401`, back to that tournament's PIN screen). A PIN change in one tournament signs out only that
     tournament's referees.
  7. Default: the referee screens of a tournament live under `/t/<id>/referee`.
- **History:** 2026-12-14: imported from Product Spec v0.3 §9, §17.5. 2026-12-17: owner's decision on #708:
  wrong PINs never lock the shared address, only a device; item 5 settled by default.
  2026-12-18: owner's decision (multi-tournament platform): item 6 added (a PIN per tournament; a referee signs in to one
  tournament). 2026-12-18: item 7 settled by default, 2026-12-18 (owner's "all ★" on #1001).

### SCO-002 The match list shows each table's next matches first
- **Status:** implemented
- **Delivered by:** server side of items 1 to 3: #298; the screen, items 1 to 3: #322
- **Acceptance:**
  1. The referee's home screen lists the matches that can be scored: called or in play, and each
     table's queued matches.
  2. Each table's next matches come first, grouped by table; then the rest.
  3. A live match locked by another device shows as live, with the referee name.
- **History:** 2026-12-14: imported from Product Spec v0.3 §9.
  2026-12-17: Default: the list holds called and in-play matches (also on an out-of-service table, so a match can be taken over
  after a phone dies) and the queued matches of tables that are in service; "the rest" is a called or in-play match with no
  table. Finished matches, queued matches on an out-of-service table or on no table, matches of divisions that are not
  started and matches without both players never appear. The lock is shown as `own`, `other` or `expired` from the
  `X-Device-Id` header; the device id is never returned. (settled by default, 2026-12-17)
  2026-12-17: Default: the device that holds the lock sees its own match as `own` even after the lock ran out, because its
  next tap renews the lock (SCO-005); other devices see `expired`. Its match stays on top of the list. (settled by default, 2026-12-17)

### SCO-003 Starting a match locks it to the device
- **Status:** accepted
- **Delivered by:** server side of items 1 to 3: #321 (`POST /api/referee/matches/:id/start`, `startMatch` in `apps/server/src/modules/scoring/start-match.ts`); the screen, items 1 and 2 and the referee name in the referee list: #341; of item 3's "shown wherever the match appears, including TV mode", the public table snapshot's `current.refereeName` by #971 (`apps/server/src/modules/live/snapshot.ts`); the TV card by #358 (`apps/web/src/features/tv/TvTableCard.tsx`)
- **Acceptance:**
  1. To start, the referee types a name (required, 1–40 characters), sees the two players left and right
     as they stand at the table, chooses the first server and taps **Start match** (items 4 to 6).
  2. The first device to start locks the match: the lock device id and expiry are set in one atomic
     update; a second device starting at the same time gets "already live" (`409`).
  3. The match becomes `in_play`, the referee name is saved on the match only and shown wherever the
     match appears, including TV mode, and the server stamps the first set's start.
  4. The start dialog shows the two players in two columns, the left player on the referee's left and the
     right player on the referee's right, with a swap button (an accessible name, at least 44×44 CSS pixels)
     between them. At first the left player is the match's first-listed player; each tap on the swap
     button exchanges the two sides.
  5. Under each column, labelled **PODANIE**, is a circle: filled means this player serves first, empty
     means not. The circles are a radio group (`role=radiogroup`, each labelled with the player's full
     name); tapping a circle or its column selects that player and clears the other. No circle is filled
     when the dialog opens, and **Start match** is disabled until one is filled.
  6. The start request carries the chosen first server and the side order shown. The server saves the
     side on the match (SCO-015) in the same update that locks it; a start without a first server, or
     naming a player who is not in the match, is refused with `400`; a start from a device with no
     referee session is refused with `401`.
- **History:** 2026-12-14: imported from Product Spec v0.3 §9 and `docs/04-live-system.md`.
  2026-12-17: Default: a `called` match, or a queued one on a table in service, can be started; a match with no table or
  without both players, on an out-of-service table, in a division that is not started, finished, or whose table or
  player is already in play, is refused with `409` `INVALID_STATE` and the current state; an already live match gets `409`
  `MATCH_ALREADY_LIVE`. The lock lasts 2 minutes. The typed name is saved on the match and in the audit entry (ADM-005 item 1),
  never in the reply. If the started match is not the table's `called` head, the head goes back to `scheduled` (its table is
  busy, so its no-show timer must not run); a call of either player at another table is taken back the same way (the player is busy now); the started match leaves
  its queue place and the queues refill at once.
  (settled by default, 2026-12-17)
  2026-12-18: owner decision (#971): the referee's typed name saved on the match is public once the match has started (`current.refereeName` on `GET /api/public/tables` and `/tables/:id`, null before the start or when no name was typed); queue items, the lock and device ids stay private.
  2026-12-18: owner decision (#1070): items 1, 4, 5 and 6 added or changed: the dialog mirrors what the referee sees at the table (left and right, a swap button) and the first server is picked with a filled circle, none preselected and Start disabled until one is filled; the left player at first is the first-listed player; the side is saved on the match (SCO-015). Defaults: the chosen first server is sent with the start request; a missing or foreign first server is `400` (settled by default, 2026-12-18).

### SCO-004 Lock expiry and takeover
- **Status:** implemented
- **Delivered by:** server side of items 1, 2 and 4: #339 (expiry, `lockExpirySql` in `apps/server/src/modules/scoring/live-guard.ts`), #361 (`POST /api/referee/matches/:id/takeover`, `takeOverMatch` in `apps/server/src/modules/scoring/takeover.ts`), #381 (refused taps). Item 3: the admin takeover (`POST /api/admin/matches/:id/takeover`, `createAdminMatchRoutes` and `takeOverMatchAsAdmin` in `apps/server/src/modules/scoring/`, mounted in `apps/server/src/app.ts`); the confirmation screen and the old phone's refusal by #380 (`apps/web/src/features/referee/TakeoverSheet.tsx`, the takeover button on the match list and the scoring screen, the `locked` stop); the admin's takeover from the control-room board by #382 and #403 (`apps/web/src/features/control-room/MatchTakeoverControl.tsx`, `admin-takeover-api.ts`)
- **Acceptance:**
  1. The lock expires after 2 minutes with no tap from the locking device.
  2. Another referee can take over a locked match at once, after a confirmation screen; the takeover
     moves the lock to the new device and writes an audit entry.
  3. The admin can always take over.
  4. After a takeover, the old device's next tap is refused with the current state and a message that
     another device now scores the match.
- **Default:** (items 1 to 4) The lock runs out 2 minutes after the database's clock and every accepted action extends it. A takeover of a live lock needs `confirmed: true`; an expired one does not. The holder of a live lock cannot take over from itself; the holder of an expired lock may take it again. The takeover raises the version and keeps the undo history. A refusal carries the state without the other referee's name or device id. A referee takeover sends a `refresh` event for the match on its table, because the referee name is shown publicly. The admin takeover needs no confirmation and no typed name, keeps the match's referee name, and is audited as `admin: <email>`.
- **History:** 2026-12-14: imported from Product Spec v0.3 §2, §9.
  2026-12-17: the defaults above settled by default (2026-12-17).
  2026-12-18: implemented; the admin takeover from the board (#382, #403).

### SCO-005 Scoring by tapping a player's panel
- **Status:** accepted
- **Delivered by:** server side of item 3: #340 (`POST /api/referee/matches/:id/tap`, `applyTap` in `apps/server/src/modules/scoring/tap.ts`); items 1, 2 (score and sets, who serves by #386; the Undo button of item 2 by #387) and 4 by #368 (`ScoringScreen` in `apps/web/src/features/referee/`, the queue in `tap-queue.ts`)
- **Acceptance:**
  1. The scoring screen shows two large panels, one per player; a tap on a panel adds one point to
     that player in the current set. There is no number entry anywhere.
  2. The screen shows the score, sets won, who serves (RUL-002), and an always-visible Undo button.
  3. Each tap is applied by the server as LIV-001 and LIV-003 describe.
  4. Tap targets are at least 44×44 CSS pixels; the panels fill most of the screen.
  5. The two panels sit where the players stand (SCO-015), and the screen is laid out as SCO-017 says
     (larger numbers, serve ball, per-player controls, a bigger Undo).
- **History:** 2026-12-14: imported from Product Spec v0.3 §7.1 and `docs/02-flows.md`.
  2026-12-18: owner decision (#1070, #1076): item 5 added, back to accepted so the new layout is built and tested.
  2026-12-17: Default: a tap writes no audit entry (an entry per point would be a point history, which LIV-001 item 3
  forbids); the version is checked but not raised by a tap, the sequence number orders taps; the holding device's tap
  renews the lock, also after it expired if nobody took the match over. (settled by default, 2026-12-17)

### SCO-006 The app asks to finish a set
- **Status:** implemented
- **Delivered by:** server side of item 2: #364 (`POST /api/referee/matches/:id/confirm-set`, `confirmSetForMatch` in `apps/server/src/modules/scoring/confirm-set.ts`); the question and its refusals (items 1 to 3) on the scoring screen: #388 (`apps/web/src/features/referee/FinishSetDialog.tsx`, `ScoringScreen.tsx`, `tap-queue.ts`); item 3's refusal of a point past a finished score is #340
- **Acceptance:**
  1. As soon as the score is a finished set (RUL-001), the app asks "Finish this set?" in Slovak.
  2. Confirming stores the set (points, start and end time) and opens the next one.
  3. Cancelling keeps the set open so a mis-tap can be undone; no point can be added past a finished
     score without undo.
- **History:** 2026-12-14: imported from Product Spec v0.3 §7.1.
  2026-12-17: Default: a confirm takes the next sequence number like a tap and raises the match version by one (the reply carries
  it); the version rises whenever stored match data changes (a set is written or reopened, status, winner, lock holder), not for a tap
  or the undo of a point. A set that wins the match is stored, no next set opens, and the reply says `matchWon: true`.
  Confirming a set also ends a running timeout.
  (settled by default, 2026-12-17)

### SCO-007 The app asks to finish the match
- **Status:** implemented
- **Delivered by:** item 2 by #383 (`POST /api/referee/matches/:id/finish`, `apps/server/src/modules/scoring/finish-match.ts`); item 3 by #408 (the return to the list with its notice, `ScoringScreen.tsx`, `use-scoring.ts`, `MatchList.tsx`); item 1 by #408 (the question shows the sets and every set's points, the deciding one included: the referee list carries the finished sets as `score.games` in `apps/server/src/modules/scoring/service.ts`, `FinishMatchDialog.tsx`, `tap-queue.ts`)
- **Acceptance:**
  1. When a player has won the sets needed (2 of 3, 3 of 5, 4 of 7), a popup summarises the result in
     sets and points.
  2. Confirming completes the match (winner, status `completed`), frees the table, moves its queue up
     and writes the rows and events as LIV-007 says.
  3. After finishing, the app returns to the match list.
- **History:** 2026-12-14: imported from Product Spec v0.3 §7.1.

### SCO-008 Undo
- **Status:** implemented
- **Delivered by:** `apps/server/src/modules/scoring/undo.ts`, `apps/server/src/modules/scoring/routes.ts` (`POST /api/referee/matches/:id/undo`), `packages/rules/src/scoring.ts` (#363); the Undo button on the scoring screen (`apps/web/src/features/referee/`: `tap-queue.ts` `canUndo`/`undo-*`, `tap-send.ts` `sendUndo`, `use-scoring.ts`, `ScoringScreen.tsx`) (#387)
- **Acceptance:**
  1. Undo steps back as RUL-003 says, also reopening a confirmed set.
     Default: a reopened set gets its end stamp back and the Game row of the set the confirm opened is removed;
     the match's version rises (a Game row changed); an undo of one point does not raise it.
  2. Every undo writes an audit entry.
  3. Undo needs no confirmation: one tap undoes. (Cards and timeouts do need one, SCO-009, SCO-016.)
- **History:** 2026-12-14: imported from Product Spec v0.3 §7.1. 2026-12-17: #363 delivered both items; the reopen
  rules of item 1 settled by default (2026-12-17).
  2026-12-18: owner decision (#1076): item 3 added, Undo without confirmation (already so; now explicit). Undo does not remove a card or a timeout; those have their own confirmed removal (SCO-009, SCO-016) (settled by default, 2026-12-18).

### SCO-009 Timeout
- **Status:** accepted
- **Delivered by:** items 2 and 3 server side by #365 (`POST /api/referee/matches/:id/timeout/start` and `/timeout/cancel`, `apps/server/src/modules/scoring/timeout.ts`, audit `timeout.start` and `timeout.cancel`); item 1 on the phone by #389 (the timeout button and the full-screen countdown, `apps/web/src/features/referee/use-timeout.ts`, `TimeoutCountdown.tsx`); item 1 on the TV by #384 (the countdown on the table's card, `apps/web/src/features/tv/TvTableCard.tsx`, `tv-clock.ts`); items 4 to 9 wait for their issue (#1076)
- **Acceptance:**
  1. The Timeout button starts a one-minute countdown shown full-screen on the referee's phone and on
     that table's TV card.
  2. The countdown can be cancelled early.
  3. The timeout's end time exists only in the live state, set from the server clock.
  4. Each player has one timeout per match. The Timeout button sits in that player's control row
     (SCO-017) and asks for a confirmation before it starts the countdown.
  5. Once a player's timeout has been used the match stores it, and that player's button is greyed out and
     cannot be tapped. A second start for the same player on the same match is refused by the server with
     `409` `TIMEOUT_ALREADY_USED`, and no countdown starts.
  6. Cancelling the countdown early (item 2) does not give the timeout back. Removing a used timeout (for
     a mis-tap) is a separate action that asks for a confirmation and writes an audit entry; it greys the
     button in again.
  7. The button shows a generic table tennis timeout icon (a plain icon drawn for this app). It never uses the WTT name, logo or artwork.
  8. The TV card shows the same icon on the side of each player whose timeout is used, when the
     tournament setting `showTvTimeoutIcon` is on; the setting defaults to on, the organiser can turn it
     off in the tournament setup (ADM-002), and when it is off the TV shows no icon (the countdown of
     item 1 still shows).
  9. Only a referee session that holds the match's lock (SCO-004) can start, cancel or remove a timeout;
     any other call is refused as a refused tap is (SCO-004), and with no session with `401`. The public
     table snapshot carries only whether each player's timeout is used, no lock or device id.
- **History:** 2026-12-14: imported from Product Spec v0.3 §7.1.
  2026-12-18: owner decision (#1076): items 4 to 9 added and the requirement set back to accepted. Timeout once per player per match, greyed after use, confirmation before it starts, a generic timeout icon on the phone and, per player, on the TV; the countdown stays one minute. Settled by default, 2026-12-18: the TV icon is governed by a tournament setting that defaults to on (the owner's "by params" read this way); cancelling a countdown does not return the timeout; removal is confirmed and audited; the refusal code is `TIMEOUT_ALREADY_USED`. The columns for the used state go on the match and must migrate before the 27 December freeze.

### SCO-010 Walkover, retirement and flagging an issue
- **Status:** accepted
- **Delivered by:** item 3 server side and item 4 for it by #286 (`POST /api/referee/matches/:id/flag`, `modules/issue-flags`, audit `flag.raise`); item 1 server side and its audit (item 4) by #342 (`POST /api/referee/matches/:id/walkover`, `modules/scoring/walkover.ts`, audit `match.walkover`); item 2 server side and its audit (item 4) by #404 (`POST /api/referee/matches/:id/retire`, `modules/scoring/retire.ts`, audit `match.retire`); item 1 confirmation and item 3 on the referee screen by #369 and #391 (the walkover sheet and the issue sheet in `apps/web/src/features/referee/`); the item 2 confirmation on the referee screen by #414 (`apps/web/src/features/referee/RetireSheet.tsx`, offered from the scoring screen); item 3's control-room part (the flag shown in the live control room, TAB-006) waits for its TAB-006 issue, so item 3 is partly delivered
- **Default:** a flag can be raised only on a match the referee still sees (scheduled, called or in play); a match that is completed, walkover, retired or cancelled refuses it (409 on the match). A second open flag of the same kind on the same match writes nothing and returns the first. There is no rate limit: the open-flag rule caps a match at three open flags, and the route needs a referee session.
- **Acceptance:**
  1. The referee can record a walkover for either player (RUL-014), after a confirmation.
  2. The referee can record a retirement mid-match (RUL-014), after a confirmation.
  3. The referee can flag an issue to the admin: injury, dispute or a table problem. There is no free
     text. The flag stores the referee's name, and it appears in the live control room (TAB-006).
  4. Each of these writes an audit entry.
  5. A red card (SCO-016) ends the match with the opponent winning; it is recorded like a flagged walkover
     (RUL-014 item 3) and writes its own audit entry. The Retirement and Report-a-problem buttons are
     global, side by side at the bottom of the scoring screen (SCO-017).
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.5, §9. 2026-12-16: owner's answer to the
  schema questions (#184): item 3 drops the optional note and stores the referee's name. 2026-12-17: settled by default: a flag on a match that is over is refused (see Default), since the referee's list no longer shows it. 2026-12-17: settled by default: no rate limit on flags; the open-flag rule (see Default) caps them.
  2026-12-18: owner decision (#1076): item 5 added (the red-card result and the global buttons).

### SCO-011 The no-show timer prompts a walkover
- **Status:** implemented
- **Delivered by:** item 1 server side by #323 (tournament setting `noShowMinutes` in `apps/server/src/modules/tournament/validation.ts`; `calledAt` and `noShowAt` in the referee match list); item 2 on the referee screen by #394 (`NoShowTimer` in `apps/web/src/features/referee/`, the walkover prompt)
- **Acceptance:**
  1. When a match is called, a no-show timer starts (default 10 minutes, configurable). It counts from
     the last change to the match, so changing a called match (moving it to another table, for
     example) restarts it.
     Default: the setting is a whole number of minutes from 1 to 60 (10 when absent or invalid); the
     server sends the call time and the time the timer runs out with each called match.
  2. When it runs out with the match not started, the referee is prompted to record a walkover.
- **History:** 2026-12-14: imported from Product Spec v0.3 §8. 2026-12-14: owner's answer to
  `context.md` §8 item 5 (#43, option a): straight to a walkover prompt, default 10 minutes ("plenty
  of time to find the player"). 2026-12-16: owner's answer to the schema questions (#300): no separate
  call time is stored; item 1 counts from the match's last change. 2026-12-17: settled by default: the timer range is 1 to 60 minutes.

### SCO-012 Corrections to completed matches
- **Status:** accepted
- **Delivered by:** items 1 and 2 server side by #405 (`POST /api/referee/matches/:id/correct`, `modules/scoring/correct.ts`, audit `match.correct`) and on the phone by #418 (`CorrectionSheet.tsx`, the completed matches in the referee list, named by division and group); item 3 (the knock-on preview) waits for #415; tests: `correction-sheet.test.tsx`, `correct-list.test.ts`, `correct.test.ts`, `e2e/referee-correction.spec.ts`
- **Acceptance:**
  1. A referee can edit a completed match until the admin finishes that stage; after that, only the
     admin can.
  2. Every correction records who, when, the old value and the new value.
  3. If a correction changes who advances, the app shows the knock-on effect before confirming.
- **History:** 2026-12-14: imported from Product Spec v0.3 §7. 2026-12-18: items 1 and 2 delivered on the phone by #418.

### SCO-013 Taps survive a bad connection
- **Status:** implemented
- **Delivered by:** items 1 to 3 by #392 (the stored queue and the not-synced badge: `tap-store.ts`, `tap-queue.ts` `restore`, `ScoringScreen.tsx`), #410 (the replay in order with the same request ids: `tap-send.ts`, `use-scoring.ts`) and #419 (the drop on a conflict or an admin version change: `tap-queue.ts` `list` and `refused`); item 4 by #420 (`use-timeout.ts` takes the running timeout's end from the first list, `ScoringScreen.tsx`, the list's `score.timeoutEnd`); tests: `tap-store.test.ts`, `tap-queue.test.ts` (restore, a newer version), `scoring-offline.test.tsx`, `scoring-real-server.test.tsx` (a reload replays the tap), `e2e/referee-offline.spec.ts`, `scoring-resume.test.tsx`, `referee-list-timeout.test.ts`, `e2e/referee-resume.spec.ts`
- **Acceptance:**
  1. While offline, the phone queues taps and shows a visible "not synced" badge.
  2. On reconnect it replays them in order (LIV-003); the badge clears when all are applied.
  3. If the admin edited the same match meanwhile, the phone shows a conflict warning and the server's
     state wins.
  4. A referee device that drops out resumes from the live state in Postgres (LIV-005).
- **History:** 2026-12-14: imported from Product Spec v0.3 §13 and `docs/04-live-system.md`.

### SCO-014 Set and match times come from the server
- **Status:** accepted
- **Delivered by:** server side of item 1: each set's start is stamped by #321 and #364, its end by #364; the screen timers (item 2) by #390 (`match-timers.tsx`, `server-clock.ts`) on the referee's phone and by #993 and #409 on the TV card (each finished set's duration from its stamps, the running set and match time; `TvTableCard.tsx`); the total time shows the running match, not a finished one
- **Acceptance:**
  1. The server stamps each set's start and end; the match's total time is from the first set's start
     to the last set's end.
  2. Screens compute running timers from these stamps, never from their own clocks.
- **History:** 2026-12-14: imported from Product Spec v0.3 §7.1 and `docs/04-live-system.md`.

### SCO-015 The screens show the players on the sides they stand at the table
- **Status:** accepted
- **Delivered by:** waits for its issue (#1070)
- **Acceptance:**
  1. When a match starts (SCO-003) the match stores which player stands on the referee's left; the other
     is on the right. The value is set once at the start and never changes during the match. It is a new
     column on the match and must migrate before the 27 December freeze.
  2. In set 1 the scoring screen shows the left player's panel on the left and the right player's panel
     on the right, so the tap buttons match the table.
  3. After each finished set (confirmed, SCO-006) the screen swaps the sides, so in set 2 the players
     are shown the other way round, in set 3 as at the start, and so on. The swap is display only: the
     stored score, sets, serve, cards and timeouts stay keyed by player and move with the player's card.
     An undo that reopens a set (SCO-008) restores that set's side order.
  4. The TV card and the public table snapshot show the same left and right order as the scoring screen
     for the set in play, from the stored side and the number of finished sets.
  5. A match that has not started has no side; the public snapshot returns the players in their listed
     order and no side. The side is a public field (names are public already); no age, sex or contact
     detail is added to any public route.
  6. A start that names an invalid side order is refused with `400` (SCO-003 item 6).
- **History:** 2026-12-18: owner decision (#1070): sides are the physical table ends; the order carries on to the scoring screen and the TV card and is saved on the match; sides swap automatically after each finished set (display only). Settled by default, 2026-12-18: the TV and public table follow the swap too, the side is not changed after the start, and the number of finished sets, not a stored flag, gives the current side.

### SCO-016 Yellow and red cards
- **Status:** accepted
- **Delivered by:** waits for its issue (#1076)
- **Acceptance:**
  1. Each player can be given at most one yellow and one red card in a match. The two cards sit in the
     player's control row on the scoring screen (SCO-017), greyed while not given and shown in their real
     colour (yellow, red) once given.
  2. Giving a card asks for a confirmation first, then the server stores it on the match with the time,
     and it shows on the phone, the TV card and the public table (DSH-002, DSH-007) at once. A second
     card of the same colour for the same player is refused with `409` `CARD_ALREADY_GIVEN`; a card on a
     match that is not `in_play` is refused with `409` `INVALID_STATE`.
  3. A yellow card is a record only: it changes no score and ends nothing.
  4. A red card ends the match at once and the opponent wins, as a flagged walkover: sets needed for a
     win (2-0, 3-0 or 4-0), no points counted (RUL-014 item 3), the table is freed and its queue moves up
     (SCO-007 item 2). The match shows as won by the opponent, with the red card visible.
  5. Removing a yellow card asks for a confirmation and writes an audit entry; the card goes grey again.
     A red card is removed only as a correction of the completed match (SCO-012), which also undoes
     the result it caused.
  6. Giving a card, removing a card and the red-card result each write an audit entry with the card's
     colour and the player's id, with no names or other personal data. A card writes no point history
     (LIV-001 item 3).
  7. Only a referee session that holds the match's lock (SCO-004) can give or remove a card; another
     device is refused as a refused tap is, and a call with no session gets `401`. The public routes
     return only which cards each player has, nothing about the referee's device or lock.
  8. A card is not a penalty by itself: no point is awarded or removed for a yellow card.
- **History:** 2026-12-18: owner decision (#1076): cards move into scope for this event (the out-of-scope line in `context.md` §4 and `AGENTS.md` lists them; the owner overrides it on 2026-12-18 and the files are the owner's to update). One yellow and one red per player per match, greyed while unused, confirmation for giving, removal confirmed and audited, yellow record-only, red ends the match with the opponent winning, visible on the TV card and the public table. The columns for card state go on the match and must migrate before the 27 December freeze. Settled by default, 2026-12-18: the red-card result is recorded like a walkover (RUL-014 item 3); a red card is removed only through a correction (SCO-012); the refusal codes are `CARD_ALREADY_GIVEN` and `INVALID_STATE`.

### SCO-017 The scoring screen is laid out like the table
- **Status:** accepted
- **Delivered by:** waits for its issue (#1076)
- **Acceptance:**
  1. Each player's card shows the name at the top and, much larger than before, the sets won and the
     points of the current set; the numbers are at least twice the earlier size (the phone is
     390×844) and readable at arm's length.
  2. The serve indicator (RUL-002) is a ball: a filled circle in the card's bottom-right corner of the
     player who serves, an empty circle on the other. The "PODÁVA" badge is gone. The ball is the same
     circle as in the start dialog (SCO-003 item 5).
  3. At the bottom of each card is that player's control row: the timeout button (SCO-009), then the
     yellow and the red card (SCO-016), each at least 44×44 CSS pixels. Buttons already used are greyed.
  4. Below the two cards the global buttons sit next to each other: **Retirement** ("Zaznamenať
     odstúpenie", SCO-010 item 2) and **Report a problem** ("Nahlásiť problém", SCO-010 item 3). They
     belong to the match, not a player.
  5. The Undo button is bigger than the Retirement and Report-a-problem buttons and always visible
     (SCO-005 item 2); one tap undoes, with no confirmation (SCO-008 item 3).
  6. The cards are in the order of SCO-015, so the left card is the player on the referee's left in
     every set; the grey, the card colours and the used timeout move with the player when the sides swap.
  7. All text is Slovak, from the translation files, and the layout fits 390×844 without scrolling for a
     match in play; with no session or lock the controls are disabled as SCO-004 says.
- **History:** 2026-12-18: owner decision (#1076): rearranged screen from the owner's sketch: larger numbers, serve ball in the corner, a control row per player, global Retirement and Report-a-problem buttons side by side, bigger Undo. Settled by default, 2026-12-18: "at least twice the earlier size" is the measurable reading of "upscale the numbers"; the layout is composed from the prototype's existing parts (ADR 0015) since `design/v0/` has no such screen.
