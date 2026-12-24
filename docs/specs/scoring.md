# Spec: referee scoring

- **Module:** the referee's phone app and the match-scoring endpoints; `apps/server/src/modules/scoring`, `apps/web/src/features/referee` · **Prefix:** SCO · **Epic:** #22, #23, #24, #25, #1396
- **Intent:** `context.md` §2, §4 item 5 · **ADRs:** 0006, 0007 · **Design:** `docs/02-flows.md` (Referee flow), `docs/04-live-system.md`

## Purpose
Referees sign in with one shared PIN, pick a match, type their name and score it by tapping large
panels, never by typing numbers. One device scores a match at a time; every change is audited.

## Requirements

### SCO-001 Referees sign in to one tournament with its shared PIN
- **Status:** accepted
- **Delivered by:** items 1, 2 by the earlier sign-in work (`auth.test.ts`); item 3 by #708 (counted per device); item 4 by the PIN screen; item 5 is the default settled on #708; item 6 by #1029 (server: a PIN, cookie, match list and refusal per tournament under `/api/referee/t/<id>`, `per-tournament-referee.test.ts`; the screens move with #1030); item 7, the referee screens under `/t/<id>/referee`: #1030; item 8, the sign-out from the header: #1400 (`apps/web/src/features/referee/RefereeShell.tsx`, `e2e/header-sign-out.spec.ts`); its sending or discarding of what waits: #1443 (`sign-out-outbox.ts`, `use-header-sign-out.ts`). Status stays `accepted` until the PIN screen is checked on a phone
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
  8. A referee can sign out from the header (DSH-015): it ends this browser's referee session of that tournament
     (`POST /api/referee/t/<id>/signout`, which clears the cookie) and opens the tournament's PIN screen; the match
     list then needs the PIN again. Actions not yet sent are sent first or discarded (SCO-013 item 5); none replays
     after a new sign-in. Default: it does not end or release a match: a match this phone holds stays live and can be
     taken over (SCO-004).
- **History:** 2026-12-14: imported from Product Spec v0.3 §9, §17.5. 2026-12-17: owner's decision on #708:
  wrong PINs never lock the shared address, only a device; item 5 settled by default.
  2026-12-18: owner's decision (multi-tournament platform): item 6 added (a PIN per tournament; a referee signs in to one
  tournament). 2026-12-18: item 7 settled by default, 2026-12-18 (owner's "all ★" on #1001). 2026-12-18: item 7 delivered by #1030.
  2026-12-22: owner's decision on #1397 (epic #1396): item 8 added (the referee's sign-out in the web; the endpoint
  exists). Its Default settled by default, 2026-12-22. 2026-12-22: item 8 delivered by #1400.
  2026-12-22: owner's answer on #1453 (owner, 22 Dec 2026, answer 1): item 8 no longer keeps taps not yet sent for
  a later sign-in; sign-out sends them or discards them (SCO-013 items 5 to 7).
  2026-12-22: item 8's sending or discarding (SCO-013 item 5) delivered by #1443.

### SCO-002 The match list shows each table's next matches first
- **Status:** implemented
- **Delivered by:** server side of items 1 to 3: #298; the screen, items 1 to 3: #322; item 4 on the server by #1412 (`nickname` in the list; test `apps/server/src/modules/public/__tests__/signed-in-names.test.ts`) and on the referee screens by #1414 (`MatchList.tsx`, the scoring screen and its sheets; test `e2e/player-nickname.spec.ts`)
- **Acceptance:**
  1. The referee's home screen lists the matches that can be scored: called or in play, and each
     table's queued matches.
  2. Each table's next matches come first, grouped by table; then the rest.
  3. A live match locked by another device shows as live, with the referee name.
  4. Each player is shown by the real name, followed by the nickname in smaller, muted text when the player has one
     ("Jakub Kováč · *Kubo*"), here and on the scoring screen and its sheets (REG-008 item 6); a search on the
     referee's screens matches the real name and the nickname (REG-008 item 7).
- **History:** 2026-12-14: imported from Product Spec v0.3 §9.
  2026-12-17: Default: the list holds called and in-play matches (also on an out-of-service table, so a match can be taken over
  after a phone dies) and the queued matches of tables that are in service; "the rest" is a called or in-play match with no
  table. Finished matches, queued matches on an out-of-service table or on no table, matches of divisions that are not
  started and matches without both players never appear. The lock is shown as `own`, `other` or `expired` from the
  `X-Device-Id` header; the device id is never returned. (settled by default, 2026-12-17)
  2026-12-17: Default: the device that holds the lock sees its own match as `own` even after the lock ran out, because its
  next tap renews the lock (SCO-005); other devices see `expired`. Its match stays on top of the list. (settled by default, 2026-12-17)
  2026-12-22: owner's decision (#1406, epic #1405): item 4 added (the nickname beside the real name, answer 5a; the search
  matching both settled by default, 2026-12-22). Status back to accepted until the nickname build.
  2026-12-22: item 4 implemented on the server via #1412; the screens follow in #1414.
  2026-12-22: item 4 delivered on the screens by #1414; status to implemented.

### SCO-003 Starting a match locks it to the device
- **Status:** accepted
- **Delivered by:** server side of items 1 to 3: #321 (`POST /api/referee/matches/:id/start`, `startMatch` in `apps/server/src/modules/scoring/start-match.ts`); the screen, items 1 and 2 and the referee name in the referee list: #341; of item 3's "shown wherever the match appears, including TV mode", the public table snapshot's `current.refereeName` by #971 (`apps/server/src/modules/live/snapshot.ts`); the TV card by #358 (`apps/web/src/features/tv/TvTableCard.tsx`)
- **Acceptance:**
  1. To start, the referee types a name (required, 1–40 characters), sets the players' sides and
     chooses the first server (SCO-015) and taps **Start match**.
  2. The first device to start locks the match: the lock device id and expiry are set in one atomic
     update; a second device starting at the same time gets "already live" (`409`).
  3. The match becomes `in_play`, the referee name is saved on the match only and shown wherever the
     match appears, including TV mode, and the server stamps the first set's start.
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
  2026-12-18: owner decision (#1070): item 1 also sets the players' sides; the dialog's layout and the
  side's effect are SCO-015.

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
- **Status:** implemented
- **Delivered by:** server side of item 3: #340 (`POST /api/referee/matches/:id/tap`, `applyTap` in `apps/server/src/modules/scoring/tap.ts`); items 1, 2 (score and sets, who serves by #386; the Undo button of item 2 by #387) and 4 by #368 (`ScoringScreen` in `apps/web/src/features/referee/`, the queue in `tap-queue.ts`); items 5 to 7 by #1076 (the control row per player card, the serve ball in the panel, the large Undo with retirement and the issue flag under it: `ScoringScreen.tsx`, `ControlSheet.tsx`, `referee-scoring.css`); item 5's sizing and item 2's removed set strip by #1314 (`.ref-points-fit` in `ScoringScreen.tsx` and `referee-scoring.css`)
- **Acceptance:**
  1. The scoring screen shows two large panels, one per player; a tap on a panel adds one point to
     that player in the current set. There is no number entry anywhere.
  2. The screen shows the score, sets won, who serves (RUL-002), and an always-visible Undo button.
     The sets won are shown on each player's card (item 5); there is no separate set strip (no
     "Set N" line, set chips or sets score above the cards).
  3. Each tap is applied by the server as LIV-001 and LIV-003 describe.
  4. Tap targets are at least 44×44 CSS pixels; the panels fill most of the screen.
  5. Each player's panel (a card) shows the player's full name at the top, the points and the sets
     won in numbers much larger than the rest of the screen, and the serve ball in its bottom-right
     corner: a filled circle on the player who serves, an empty circle on the other (the same ball as
     the start dialog, SCO-015 item 3). It replaces the "PODÁVA" badge. The points fill the card's
     free height between the name block and the tap hint, centred, on the phone and on the wide
     layout alike (no fixed size cap); a two-digit score shrinks to fit the card's width and never
     overflows or clips. The sets figure with its "SETY" caption above the points and the "BODY"
     caption below them are a step larger than before #1314 and stay clearly
     smaller than the points. Under the points each card
     has its own control row: the player's timeout button (SCO-009), then a yellow card and a red
     card (SCO-016). A tap on the control row never adds a point.
     Default: on a phone held sideways (landscape, at most 500 px high, whatever the width) the match line
     and the times share one bar with the back link, the name, the sets and the tap hint stand in a column
     beside the points so that the points take the card's height, and Undo, still the widest, shares one row
     with the two buttons of item 6. The whole screen fits without scrolling while no question shows: a
     lasting status ("not synced", a reported problem) takes the match line's place, and a notice lies over the
     site header until it is closed; portrait and higher wide screens keep their layout (settled by default, 2026-12-22, #1417).
     Sideways, a long player name takes at most two lines and ends with an ellipsis, and a long match line
     (the referee's typed name included) stays on one line with an ellipsis; the set or match question's
     line and a failed timeout's retry lie over the site header like a notice, sharing it half and half with
     a notice that shows at the same time, so nothing scrolls while a question is open either. On every
     screen the match time's label and value have the set time's style (settled by default, 2026-12-22, #1448).
  6. Under the two cards, Undo is the largest control, and the global row below it holds the
     retirement ("Zaznamenať odstúpenie", SCO-010 item 2) and "Nahlásiť problém" (SCO-010 item 3)
     next to each other.
  7. The cards stand on the players' sides (SCO-015 item 5); each card's timeout and card state moves
     with its player when the sides swap.
- **History:** 2026-12-14: imported from Product Spec v0.3 §7.1 and `docs/02-flows.md`.
  2026-12-18: owner decisions on #1076 (the owner's sketch of the scoring screen): items 5 to 7 added:
  larger numbers with the name at the top, the serve ball in place of the badge, a control row per
  player, a bigger Undo and the retirement and flag side by side. The item 2 "who serves" is the serve
  ball of item 5.
  2026-12-17: Default: a tap writes no audit entry (an entry per point would be a point history, which LIV-001 item 3
  forbids); the version is checked but not raised by a tap, the sequence number orders taps; the holding device's tap
  renews the lock, also after it expired if nobody took the match over. (settled by default, 2026-12-17) 2026-12-18: implemented by #1076.
  2026-12-20: owner decisions on #1314 (the owner's annotated screenshots of the card): item 5 adds
  the sizing rule (the points fill the card's free height, scaled to fit its width; the sets figure
  and the SETY/BODY captions a step larger); item 2 notes the sets won stay on each card and the set
  strip above the cards is removed, its height going to the cards.
  2026-12-20: implemented by #1314.
  2026-12-22: item 5's Default (the layout on a phone held sideways) settled by default, 2026-12-22, #1417; delivered by #1417.
  2026-12-22: item 5's Default extended (long names and match line end with an ellipsis sideways; the set or match
  question's line and the timeout retry lie over the header; the match time's label style) settled by default, 2026-12-22, #1448.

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
- **History:** 2026-12-14: imported from Product Spec v0.3 §7.1. 2026-12-17: #363 delivered both items; the reopen
  rules of item 1 settled by default (2026-12-17).

### SCO-009 Timeout
- **Status:** implemented
- **Delivered by:** items 2 and 3 server side by #365 (`POST /api/referee/matches/:id/timeout/start` and `/timeout/cancel`, `apps/server/src/modules/scoring/timeout.ts`, audit `timeout.start` and `timeout.cancel`); item 1 on the phone by #389 (the timeout button and the full-screen countdown, `apps/web/src/features/referee/use-timeout.ts`, `TimeoutCountdown.tsx`); item 1 on the TV by #384 (the countdown on the table's card, `apps/web/src/features/tv/TvTableCard.tsx`, `tv-clock.ts`); items 1 (per player) and 4 to 7 by #1076 (`player` on start, `timeout_used_a/b`, `/timeout/remove` with audit `timeout.remove`; the per-player button and its confirmations in `ScoringScreen.tsx`, `ControlSheet.tsx`, `use-timeout.ts`; the used timeout on the public table and the TV, `PlayerMarks.tsx`, `TvTableCard.tsx`; the `tvTimeoutIcon` setting, `TvSettingsPanel.tsx`); the timeout view of item 1 on the TV card and the public table page, and item 8, by #1152 (`live_match_states.timeout_player` set and cleared in `timeout.ts`, `confirm-set.ts`, `start-match.ts`; `current.timeoutPlayer` on the public table snapshot; `TvTableCard.tsx`, `TablesTab.tsx`); the player's name on every timeout view of the referee's phone (item 1) by #1236 (`score.timeoutPlayer` on the referee match list and `live.timeoutPlayer` on a refusal's match state, `service.ts`, `match-version.ts`; `TimeoutCountdown.tsx`, `timeout-notice.ts`, `use-timeout.ts`, `ScoringScreen.tsx`)
- **Acceptance:**
  1. Each player's card has its own timeout button (SCO-005 item 5). After a confirmation that names
     the player, it starts a one-minute countdown for that player, shown full-screen on the referee's
     phone. While it runs, that table's TV card (DSH-007 item 2) and its public table card on the
     Tables tab (DSH-002 item 3) switch to a timeout view; they return to the normal view when the
     countdown ends, is cancelled (item 2) or the timeout is taken back (item 5). Every timeout view on
     the referee's phone names, with the full name, the player whose timeout it is: the countdown (its
     title, text and cancel, also after a reload or a takeover, from the server's `timeoutPlayer`), the
     line shown while a timeout choice is being confirmed, the notices about one player's timeout, and
     the label of each player's timeout button.
  2. The countdown can be cancelled early.
  3. The timeout's end time exists only in the live state, set from the server clock.
  4. Each player has one timeout per match. Once it is started, the button is greyed and the server
     refuses a second timeout for that player (`409` `INVALID_STATE`). A timeout cancelled early
     (item 2) is still used.
  5. A used timeout can be taken back (a mis-tap): a tap on the greyed button asks for a
     confirmation, and taking it back makes the timeout available again and ends its countdown if it
     is still running. Taking it back writes an audit entry, as starting one does.
  6. Which player has used their timeout is a public field: the public table snapshot carries it, and
     the TV card shows a timeout icon on that player's side (DSH-007 item 2) when the tournament's TV
     timeout-icon setting is on (ADM-002 item 1). The icon is a generic timeout symbol, never the WTT
     name, logo or artwork.
  7. Undo (SCO-008) takes back points and sets only; it never takes back a timeout.
  8. The live state records whose timeout runs: `live_match_states.timeout_player`, nullable, `A` or
     `B` (a check constraint refuses any other value). `/timeout/start` sets it to the named player;
     `/timeout/cancel` and `/timeout/remove` set it to null; once `timeout_end` has passed it is
     ignored. The public table snapshot (`GET /api/public/tables` and `/tables/:id`) carries it as
     `current.timeoutPlayer`: `"A"`, `"B"` or null, null whenever no timeout runs (none started,
     cancelled, taken back, or `timeout_end` passed). It is a public field, not personal data.
- **Default:** (item 4) the used timeouts are stored on the match as `matches.timeout_used_a` and
  `matches.timeout_used_b`, boolean, not null, default false; the start request names the player
  (`A` or `B`), and one without it is refused with `400` `VALIDATION_ERROR`. Starting, cancelling and
  taking back a timeout are live actions like a tap: each takes the next sequence number and none
  raises the match version (SCO-005 Default); each sends the table's `match` refresh so the public
  screens show the change. (item 6) the setting is the `tvTimeoutIcon` key in the tournament's
  settings, true when absent, so no column is added for it. (item 5) the take-back is audited as
  `timeout.remove` with the player side, without names.
- **History:** 2026-12-14: imported from Product Spec v0.3 §7.1.
  2026-12-18: owner decisions on #1076: the timeout is per player and once per match (item 4), started
  from that player's card with a confirmation (item 1); taking it back needs a confirmation and is
  audited (item 5); used timeouts are public and show as an icon on the TV card (item 6); the countdown
  stays one minute. The columns go on the match table, migrated before the 27 Dec freeze. The setting
  that controls the TV icon (default on, a settings key), the request field and the version rule settled by default
  (2026-12-18). 2026-12-18: implemented by #1076.
  2026-12-18: owner's answers on #1086: while a timeout runs, the TV card and the public table card
  switch to a timeout view, back to normal when the countdown ends, is cancelled or the timeout is
  taken back (item 1 changed); the server records whose timeout runs in the new nullable column
  `live_match_states.timeout_player` (`A`/`B`, check constraint), public as `current.timeoutPlayer`
  (item 8 added), migrated before the 27 Dec freeze. Status back to accepted. Sound and how a
  timeout is started or cancelled are unchanged (out of scope).
  2026-12-18: the timeout view of item 1 and item 8 implemented by #1152.
  2026-12-19: owner's decision, #1236: item 1 changed: every timeout view on the referee's phone
  names the player whose timeout it is (the countdown, also after a reload or a takeover; the pending
  line; the notices about one player; the button labels). Implemented by #1236.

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
  5. On the scoring screen, the retirement (item 2) and the flag (item 3) sit next to each other in the
     row under Undo (SCO-005 item 6). A red card ends the match as SCO-016 item 3 says, not as a
     retirement.
- **History:** 2026-12-14: imported from Product Spec v0.3 §6.5, §9. 2026-12-16: owner's answer to the
  schema questions (#184): item 3 drops the optional note and stores the referee's name. 2026-12-17: settled by default: a flag on a match that is over is refused (see Default), since the referee's list no longer shows it. 2026-12-17: settled by default: no rate limit on flags; the open-flag rule (see Default) caps them.
  2026-12-18: owner decisions on #1076: item 5 added (the bottom row of the scoring screen; a red card
  is SCO-016).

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
- **Status:** implemented
- **Delivered by:** items 1 and 2 server side by #405 (`POST /api/referee/matches/:id/correct`, `modules/scoring/correct.ts`, audit `match.correct`) and on the phone by #418 (`CorrectionSheet.tsx`, the completed matches in the referee list, named by division and group); item 3 by #415 (`POST /api/referee/matches/:id/correct/preview`, the correction's `confirm`, `apps/server/src/modules/playoffs/knock-on.ts`; on the phone the sheet shows the effect and confirms it, `CorrectionSheet.tsx`); a confirmed new bracket winner resets the later matches not yet started by #429 (BRK-005 item 3); a correction that would replay a started or finished match, or need the bracket drawn again, is refused; tests: `knock-on.test.ts`, `reset.test.ts`, `correction-sheet.test.tsx`, `correct-list.test.ts`, `correct.test.ts`, `e2e/referee-correction.spec.ts`
- **Acceptance:**
  1. A referee can edit a completed match until the admin finishes that stage; after that, only the
     admin can.
  2. Every correction records who, when, the old value and the new value.
  3. If a correction changes who advances, the app shows the knock-on effect before confirming.
- **History:** 2026-12-14: imported from Product Spec v0.3 §7. 2026-12-18: items 1 and 2 delivered on the phone by #418.
  2026-12-18: item 3 delivered by #415.
  2026-12-24: fix (#1609): the text of a refused correction no longer blames the winner; it holds for every reason of the refusal.
  2026-12-24: fix (#1610): the audit entry of a confirmed correction also says when it changed who is still tied (item 2).

### SCO-013 Taps survive a bad connection
- **Status:** implemented
- **Delivered by:** items 1 to 3 by #392 (the stored queue and the not-synced badge: `tap-store.ts`, `tap-queue.ts` `restore`, `ScoringScreen.tsx`), #410 (the replay in order with the same request ids: `tap-send.ts`, `use-scoring.ts`) and #419 (the drop on a conflict or an admin version change: `tap-queue.ts` `list` and `refused`); item 4 by #420 (`use-timeout.ts` takes the running timeout's end from the first list, `ScoringScreen.tsx`, the list's `score.timeoutEnd`); tests: `tap-store.test.ts`, `tap-queue.test.ts` (restore, a newer version), `scoring-offline.test.tsx`, `scoring-real-server.test.tsx` (a reload replays the tap), `e2e/referee-offline.spec.ts`, `scoring-resume.test.tsx`, `referee-list-timeout.test.ts`, `e2e/referee-resume.spec.ts`; items 5 to 7 by #1443 (`apps/web/src/features/referee/sign-out-outbox.ts`: the stored taps of other matches sent in order with their request ids, the wait for every scoring request still out, 10 s in all, the discard and the warning; `use-scoring.ts` registers the screen on view; `tap-send.ts`, `match-outcome.ts`, `MatchList.tsx` go through `trackRequest`; `apps/web/src/features/tournament-site/use-header-sign-out.ts`, `SignInLinks.tsx`, `pin.tsx`); tests: `sign-out-outbox.test.ts`, `scoring-offline.test.tsx`, `pin-discard.test.tsx`, `header-sign-out.test.tsx`, `apps/server/src/modules/scoring/__tests__/sign-out-in-flight.test.ts`, `e2e/referee-offline.spec.ts`
- **Acceptance:**
  1. While offline, the phone queues taps and shows a visible "not synced" badge.
  2. On reconnect it replays them in order (LIV-003); the badge clears when all are applied.
  3. If the admin edited the same match meanwhile, the phone shows a conflict warning and the server's
     state wins.
  4. A referee device that drops out resumes from the live state in Postgres (LIV-005).
  5. **Sign-out sends or discards** (owner, 22 Dec 2026: "Either it's sent before they sign out or it wouldn't be").
     A waiting action is one of that tournament's actions on this phone that the server has not yet applied: the
     taps stored to send later (items 1 and 2), and any action whose request (a tap, undo, confirming a set or the
     match, finishing, timeout, walkover, retirement or any other scoring request) has been sent but not yet
     answered. The stored queue keeps holding taps only, as today. A sign-out (SCO-001 item 8) first sends the
     stored taps in order with their request ids, as in item 2, and waits for every request still unanswered. Then it
     asks the server to end the session (`POST /api/referee/t/<id>/signout`):
     - when that succeeds, every action still not applied is discarded from this phone: one refused by the server
       (item 3) and one that could not be sent or got no answer (a network error, no answer, a server error);
     - when that fails (no connection, or an answer that is not a success), nothing is discarded and nothing changes,
       as DSH-015 item 5 says: the session and the stored taps stay, and the referee can try again. Fully offline, a
       sign-out therefore fails and keeps the taps; "sent or not at all" holds because the session never ends with
       actions kept for later.
  6. **No replay into a later session.** An action stored under one referee sign-in is never sent under a later one.
     A session that ends without a sign-out (the PIN was changed, ADM-004; the cookie expired; any `401` from the
     referee routes) drops its waiting actions in the same way, at the latest when the phone next opens the PIN
     screen or signs in. Default: this also covers taps left on the phone by a page closed during a sign-out.
  7. Default: while it sends, the sign-out button shows its existing busy state and does nothing on a second tap.
     Sending and waiting stop after 10 seconds in all; what is left then counts as not sent, and the sign-out request
     follows. When anything was discarded (items 5 and 6), the referee sees one warning, once: "Niektoré akcie sa
     nepodarilo odoslať, preto boli zahodené. Skontroluj skóre zápasu." (`docs/05-slovak.md`), announced to screen
     readers. It shows where the referee lands: on the PIN screen after a sign-out from a referee page (DSH-015 item
     4) or after an ended session (item 6), below the existing notice that the session ended; on any other page, in
     the header where DSH-015 item 5 shows its failure text; after a sign-in that discarded them (item 6), on the match
     list it opens. Nothing is shown when nothing was waiting or everything
     was applied. Discarding writes nothing on the server and no audit entry; the match keeps the server's state
     (LIV-005).
- **History:** 2026-12-14: imported from Product Spec v0.3 §13 and `docs/04-live-system.md`.
  2026-12-22: owner's answer on #1453 (owner, 22 Dec 2026, answer 1): items 5 and 6 added (sign-out sends the waiting
  actions or discards them; nothing replays into a later session). The definition of a waiting action (the stored
  queue stays taps only), a failed sign-out keeping everything (DSH-015 item 5), item 6's closed page, and item 7 (the
  busy state, the 10-second limit, the warning and where it shows) settled by default, 2026-12-22. Status back to accepted until #1443 delivers items 5 to 7.
  2026-12-22: item 7's place for the warning after a sign-in that discarded actions (the match list) settled by
  default, 2026-12-22 (#1443). 2026-12-22: items 5 to 7 delivered by #1443; status implemented.

### SCO-014 Set and match times come from the server
- **Status:** accepted
- **Delivered by:** server side of item 1: each set's start is stamped by #321 and #364, its end by #364; the screen timers (item 2) by #390 (`match-timers.tsx`, `server-clock.ts`) on the referee's phone and by #993 and #409 on the TV card (each finished set's duration from its stamps, the running set and match time; `TvTableCard.tsx`); the total time shows the running match, not a finished one
- **Acceptance:**
  1. The server stamps each set's start and end; the match's total time is from the first set's start
     to the last set's end.
  2. Screens compute running timers from these stamps, never from their own clocks.
- **History:** 2026-12-14: imported from Product Spec v0.3 §7.1 and `docs/04-live-system.md`.

### SCO-015 The referee sets the players' sides at the start, and the screens follow them
- **Status:** implemented
- **Delivered by:** items 1 to 7 by #1070; item 8 by #1265 (`apps/web/src/features/referee/ChangeEndsDialog.tsx`, `reachesChangeOfEnds` in `sides.ts`, `ScoringScreen.tsx`)
- **Acceptance:**
  1. The start dialog (SCO-003 item 1) shows the two players in two columns, as they stand at the
     table from the referee's point of view: the left column is the player on the referee's left. At
     the start the left column is the match's first-listed player (player A).
  2. A swap button between the columns, with an accessible name, exchanges the two players' columns.
     It changes only the sides: who plays the match stays the same.
  3. Under each column, labelled **PODANIE**, a circle chooses the first server: filled means this
     player serves first, empty means not. The two circles are one radio group, each labelled with
     the player's full name; tapping a circle or its column fills it and empties the other. Nothing is
     filled when the dialog opens, and **Začať zápas** stays disabled until one circle is filled.
     The circles and the swap button are at least 44×44 CSS pixels on the 390×844 phone.
  4. Starting the match saves which player stood on the referee's left on the match itself (with the
     first server, in the same start request). A start request with a value other than player A or
     player B is refused with `400` `VALIDATION_ERROR`; a request without it (a phone still on the
     previous app) saves player A on the left.
  5. The scoring screen (SCO-005) shows the player on the referee's left in the left panel and the
     other in the right panel, so the tap panels match the table. After each confirmed set (SCO-006)
     the panels swap sides automatically; an undo that reopens a set (SCO-008) swaps them back. The
     swap is display only: points, sets and every stored score stay keyed by player A and player B.
  6. The public table snapshot and the TV card (DSH-007 item 2) show the two players on the same sides
     as the scoring screen for the set in play. The side is not personal data and is a public field.
  7. A match started before this requirement, with no side saved, shows player A on the left in every set.
  8. In the deciding set, at the moment the panels swap at 5 points (item 5's Default), the scoring
     screen shows a popup, **Výmena strán**, telling the referee that the players change ends. It stays
     until the referee dismisses it with one large button, **Rozumiem** (at least 44×44 CSS pixels on the
     390×844 phone); while it is open, a tap on the panels adds no point. An undo back below 5 followed by
     reaching 5 again shows it again. It is display only: no server change and no stored state. The TV
     card and the public table page show no popup; they follow the sides (item 6).
- **Default:** (item 5) the panels swap after each set, and in the deciding set they also swap once,
  when either player first reaches 5 points (the standard change of ends); an undo back below that
  point swaps them back. (item 4) the side is stored on the match as `matches.start_left`, text `A` or `B`,
  nullable with no default (null for a match not yet started or started before it existed); the side for the set in
  play is computed from it, the set number (odd sets as started, even sets swapped) and, in the deciding set, its score, never stored; with no side saved (item 7) nothing swaps.
  Starting a match writes the side in the existing `match.start` audit entry.
  (item 8) the popup opens when the score on the open scoring screen reaches 5 by a tap (the first player
  to 5 in the deciding set); a phone that opens or reloads the match with the deciding set already at 5 or
  more shows no popup, since the panels already stand swapped. A match with no side saved (item 7) shows
  no popup. The popup covers Undo, so it carries its own **Späť** button: it undoes the last point as the
  screen's Undo does (SCO-008), and the popup closes when the score drops below 5 (SCO-005 item 2's Undo
  stays reachable).
- **History:** 2026-12-18: owner decisions on #1070: the screen mirrors what the referee sees at the
  table; the sides carry on to the scoring screen and the TV card and are saved on the match (a
  migration before the 27 Dec freeze); the sides swap automatically after each finished set; no first
  server is preselected; the left player is player A at the start. The defaults above settled by
  default (2026-12-18).
  2026-12-18: owner's answer on #1081: the deciding set also swaps at 5 points (changed from the default).
  2026-12-18: implemented by #1070 (migration 0018 adds `matches.start_left`).
  2026-12-19: owner's request #1257: item 8 added (the change-of-ends popup at 5 points in the deciding set);
  the issue's defaults taken: the referee dismisses it (not a toast), taps are blocked until then, no TV or public popup.
  The item 8 Default (when it opens, its Späť button) settled by default (2026-12-19).
  2026-12-19: item 8 implemented by #1265.

### SCO-016 Yellow and red cards
- **Status:** implemented
- **Delivered by:** #1076 (`POST /api/referee/matches/:id/card` and `/card/remove`, `apps/server/src/modules/scoring/card.ts`, the red card through `closeLiveMatch` in `finish-match.ts`; columns `yellow_card_a/b`, `red_card_a/b`; the phone in `ScoringScreen.tsx`, `ControlSheet.tsx`; the public table and the TV in `PlayerMarks.tsx`, `TablesTab.tsx`, `TvTableCard.tsx`); the striped ungiven cards of item 1 by #1235 (`referee-scoring.css`, `e2e/referee-card-stripes.spec.ts`)
- **Acceptance:**
  1. Each player's card on the scoring screen has a yellow card and a red card in its control row
     (SCO-005 item 5). Each player can be given one yellow and one red card per match. A card not
     given is grey with stripes of its colour (yellow, red); a given card shows in its real colour.
  2. Giving a card asks for a confirmation that names the player and the card. A yellow card is only
     recorded: it changes no point, set or result.
  3. A red card ends the match: after its confirmation (which says that the match ends and who wins),
     the opponent wins at once, recorded as RUL-014 item 4 says. The table is freed and its queue moves
     up, and a playoff winner advances, as for a walkover (SCO-010 item 1).
  4. A given yellow card can be taken back (a mis-tap): a tap on it asks for a confirmation, and
     taking it back greys it again. A red card cannot be taken back on the phone, because the match
     is over; the admin corrects it (SCO-012, ADM-006).
  5. The server refuses a second card of the same colour for the same player (`409`
     `INVALID_STATE`), a card on a match that is not in play, and a card from a device that does not
     hold the match's lock (SCO-003).
  6. Giving a card, taking back a yellow card and a red-card result each write an audit entry, with
     the player side and the colour and without names.
  7. The cards given are a public field: the public table snapshot carries them, and the TV card and
     the public Tables tab show each given card on that player's side (DSH-002, DSH-007 item 2).
     Nothing else about the players is added.
  8. Undo (SCO-008) takes back points and sets only; it never takes back a card.
- **Default:** (items 1, 5) the cards are stored on the match as `matches.yellow_card_a`,
  `matches.yellow_card_b`, `matches.red_card_a` and `matches.red_card_b`, boolean, not null, default
  false. Giving or taking back a yellow card is a live action like a tap (the next sequence number, no
  version raise, a `match` refresh); a red card ends the match and raises the version like a
  retirement. (item 3) a red-card result keeps
  status `walkover` with the red-card column set, so the readers that count a walkover count it
  unchanged and no status is added. (item 6) the audit actions are `card.give`, `card.remove` and, for
  the red card's end of the match, `match.red_card`.
- **History:** 2026-12-18: owner decisions on #1076: cards are in scope for the first event, which
  overrides the "cards/warnings" out-of-scope line in `context.md` §4 and `AGENTS.md` (reported in
  the spec PR; those files are not edited here); one yellow and one red per player per match, greyed
  until given; a yellow card is only recorded and a red card ends the match with the opponent winning;
  a card needs a confirmation, taking one back needs a confirmation and is audited, and Undo needs
  none; cards are visible on the TV card and the public table; the columns go on the match table,
  migrated before the 27 Dec freeze. The red-card result recorded like a walkover, the columns' shape,
  the version rule and the fact that a red card cannot be taken back on the phone settled by default
  (2026-12-18). 2026-12-18: implemented by #1076.
  2026-12-19: owner's decision, #1235: item 1 changed: a card not given is grey with diagonal stripes
  of its own colour (yellow, red) instead of plain grey, so the two can be told apart before a tap.
