# Spec: buffet

- **Module:** the buffet role, the refreshments table and the buffet page; `apps/server/src/modules/buffet`, `apps/web/src/features/buffet` · **Prefix:** BUF · **Epic:** #1088
- **Intent:** `context.md` §2 (roles), §6 (privacy) · **ADRs:** 0006, 0010 · **Design:** `docs/03-data-and-api.md`

## Purpose
A buffet volunteer signs in to one tournament with a shared PIN, finds a player by search or by scanning the QR on the
player card, and confirms each time the player receives food (owner's answers on #1252, 2026-12-19: several
servings, each with its own time, no limit). The PIN is the identity: several volunteers can use it.
Owner decisions of 2026-12-18 (#1088): the owner accepts that any buffet server can confirm any player (a village
tournament where everyone knows everyone). Out of scope: meal types, payments, a diet or allergy
field, a buffet report for organisers.

## Requirements

### BUF-001 Each tournament has a buffet PIN, separate from the referee PIN
- **Status:** implemented
- **Delivered by:** #1089 (`apps/server/src/modules/tournament/`, migration 0021; the setup screen's buffet PIN panel); item 7 by #1264 (the same panel and tests as ADM-004 item 11); item 2 while a save runs by #1222 (as ADM-004 item 5, the same panel and tests)
- **Acceptance:**
  1. The admin or the tournament's organiser sets and changes the buffet PIN (4 to 8 digits) in a field of its own
     next to the referee PIN (ADM-004); the buffet PIN and the referee PIN are independent: one never opens the other.
  2. The PIN is stored as a hash plus an encrypted copy so the admin can show it again with "Show PIN", exactly as for
     the referee PIN (ADM-004, #1067), and a PIN version on the tournament. The plain PIN is never stored, logged,
     returned by a public route or written to the audit log.
  3. Changing the PIN increases the buffet PIN version and signs every buffet session of that tournament out (BUF-002
     item 2); referee sessions and other tournaments are untouched.
  4. Each change writes an audit entry (ADM-005) without the PIN, naming the tournament and the admin.
  5. A PIN shorter than 4 or longer than 8 digits, or with a non-digit, is refused with `400` and an error code; a
     user without admin or organiser rights for that tournament gets `401` or `403` and nothing changes.
  6. Schema (settled in this spec, the migration lands before the 27 Dec freeze): `tournament` gains
     `buffet_pin_hash` (text, nullable), `buffet_pin_encrypted` (text, nullable) and `buffet_pin_version` (integer, not
     null, default 1). Default: a tournament with no buffet PIN set refuses every buffet sign-in with `401`.
  7. The buffet PIN panel on the setup screen follows ADM-004 item 11 and its Default exactly, with its own copy: it
     sits right of the referee PIN panel on a wide screen and below it on the phone; "Zobraziť aktuálny PIN bufetu"
     shows only while a buffet PIN is set; the save button reads **Uložiť PIN bufetu** with no PIN set and **Zmeniť PIN
     bufetu** with one; the warning ("Zmena PIN-u odhlási celú obsluhu bufetu naraz…") shows only as the popup on
     **Zmeniť PIN bufetu**, never as a box in the panel.
- **History:** 2026-12-18: new, owner decision on epic #1088. Item 6 (nullable until set, version starts at 1) settled
  by default, 2026-12-18. The migration (the `refreshments` table, BUF-003, and these columns) must land before the 27
  Dec freeze; no migration after it. PR #1078 (not merged) changes ADM-004; this requirement refers to it by ID only.
  2026-12-19: changed, owner's request #1264, 2026-12-19: item 7 added (the panel changed alike with the referee PIN
  panel, ADM-004 item 11); the focus, touch and tooltip-card defaults are ADM-004's, settled by default, 2026-12-19.
  Back to `accepted` until the build delivers item 7.
  2026-12-19: item 7 delivered by #1264.

### BUF-002 A buffet server signs in with the PIN and a typed name
- **Status:** implemented
- **Delivered by:** items 1 to 3, 5, 6 and item 4's name kept on the device by #1089 (`apps/server/src/modules/buffet/`); item 4's audit of confirms and undos (`buffet: <name> (<device>)`) and the PIN screen by #1090 (`apps/server/src/modules/buffet/routes.ts`, `service.ts`; test `apps/server/src/modules/buffet/__tests__/buffet-page.test.ts`; `apps/web/src/features/buffet/`; tests `apps/web/src/features/buffet/__tests__/BuffetPage.test.tsx`, `e2e/buffet-page.spec.ts`)
- **Acceptance:**
  1. A correct PIN plus a name (1 to 60 characters, trimmed) gives the device a signed cookie valid for 12 hours that
     names the tournament and carries its buffet PIN version. An empty or over-long name, or a missing PIN, is `400`.
  2. After the admin changes the buffet PIN (BUF-001), every buffet cookie of that tournament stops working at its
     next request (`401`, back to the buffet PIN screen).
  3. A wrong PIN is `401`. After 5 wrong attempts from a device within 10 minutes, that device is refused (`429`)
     until 10 minutes from the first wrong attempt have passed, counted in Postgres. Default: the device identity and
     the shared-address protections are those of SCO-001 items 3 and 5, with counters kept apart from the referee's, so
     failed buffet tries never count against referees.
  4. The name is typed once at sign-in and kept on the device (not asked again until the cookie ends). Each confirm
     and undo (BUF-005, BUF-006) writes an audit entry (ADM-005) that holds this name and the device id, never the PIN.
     The name is not shown in the buffet table and not returned by any public route.
  5. A buffet cookie is accepted only for the tournament it names; a request about another tournament is refused
     (`401`).
  6. The sign-in endpoint and cookie live under `/api/buffet/t/<id>`; the page under `/t/<id>/buffet` (PLT-014).
- **History:** 2026-12-18: new, owner decision on epic #1088. Items 3 and 6 settled by default, 2026-12-18.
  2026-12-19: delivered by #1090.

### BUF-003 Refreshments are stored one row per serving
- **Status:** implemented
- **Delivered by:** #1089 (`apps/server/src/modules/buffet/schema.ts`, migration 0021); the one-row-per-serving change
  by #1252 (migration 0025; tests `apps/server/src/modules/buffet/__tests__/buffet-session.test.ts`, `buffet-page.test.ts`)
- **Acceptance:**
  1. Table `refreshments`: `id` (uuid, primary key), `tournament_id` (references the tournament, not null),
     `player_id` (references the player, not null), `received_at` (timestamp with time zone, not null). Each row is one
     serving: a player has had food exactly when at least one row exists, and each `received_at` is when that serving
     was confirmed. There is no limit on rows per player.
  2. There is no unique constraint on (`tournament_id`, `player_id`): a new migration before the 27 Dec freeze drops
     the constraint `refreshments_tournament_player_unique` (created by migration 0021) and changes nothing else; rows
     that exist when it runs are kept unchanged.
  3. Deleting a player (PRV-004) deletes all their refreshments rows; deleting a tournament deletes its rows.
  4. The table holds no name, sex, age, contact or buffet server's name.
  5. Default: when a duplicate merge (REG-004) removes a record, all of that record's rows move to the kept record, so
     no confirmed serving is lost (before #1252 a row moved only when the kept record had none).
- **History:** 2026-12-18: new, owner decision on epic #1088. Default: undo (BUF-006) deletes the row, the audit log
  keeps the history; row removal on player and tournament delete by cascade, settled by default, 2026-12-18. Migration
  before the 27 Dec freeze.
  2026-12-19: changed, owner's answers on #1252, 2026-12-19: one row per serving, no limit; the unique constraint is
  dropped by a new migration before the freeze and existing rows stay (items 1 and 2). Item 5 (the REG-004 merge moves
  all rows) settled by default, 2026-12-19.
  2026-12-19: delivered by #1252.

### BUF-004 The buffet page lists the tournament's players with all their serving times
- **Status:** implemented
- **Delivered by:** #1090 (`apps/server/src/modules/buffet/routes.ts`, `service.ts`; test `apps/server/src/modules/buffet/__tests__/buffet-page.test.ts`; `apps/web/src/features/buffet/`; tests `apps/web/src/features/buffet/__tests__/BuffetPage.test.tsx`, `e2e/buffet-page.spec.ts`); all serving times by #1252 (`BuffetTable.tsx`; tests `buffet-page.test.ts`, `BuffetPage.test.tsx`, `e2e/buffet-page.spec.ts`); the nickname of items 1 and 3 on the server by #1412 (test `apps/server/src/modules/public/__tests__/signed-in-names.test.ts`) and on the screen by #1414 (`BuffetTable.tsx`; test `e2e/player-nickname.spec.ts`)
- **Acceptance:**
  1. Page `/t/<id>/buffet` shows, to a signed-in buffet session, a table of every player of the tournament with the
     full name and the player's servings only: every serving's time as `hh:mm`, or "not received" when there is none
     (Default: oldest first). It shows no sex, age, division, group, contact, token or personal link, and the endpoint behind it
     returns only the player id, the full name, the received flag and the serving times. A player with a nickname
     (REG-008) shows it after the full name in smaller, muted text ("Jakub Kováč · *Kubo*"), and the endpoint returns
     it too.
  2. Rows are sorted by `Intl.Collator('sk')` on the name (`Čech` after `Cyril`, as Slovak collation orders them).
  3. A search box filters the rows while typing; matching ignores diacritics and case (`stefan` finds `Štefan`), using
     the app's search column (`unaccent`, I18N). It matches the full name and the nickname (REG-008 item 7): "kubo"
     and "kovac" both find "Jakub Kováč · *Kubo*".
  4. Without a buffet session the page shows the PIN screen and the endpoint answers `401`; a referee, an admin
     session in the same browser, or a player's personal-link token does not open it.
  5. Slovak text only from `apps/web/src/locales/sk/`; errors are codes. Withdrawn or cancelled registrations
     (REG-007) are not listed. Default: waitlisted and pending registrations are listed (they may eat too); the
     search asks the server 200 ms after the last key.
- **History:** 2026-12-18: new, owner decision on epic #1088. Item 5's exclusion of withdrawn or cancelled players
  settled by default, 2026-12-18.
  2026-12-19: delivered by #1090; item 5's Default (waitlisted and pending listed, 200 ms search delay) settled by default, 2026-12-19.
  2026-12-19: changed, owner's answers on #1252, 2026-12-19: the row shows all the player's serving times, not one
  received flag (item 1); its oldest-first order settled by default, 2026-12-19.
  2026-12-19: delivered by #1252.
  2026-12-22: owner's decision (#1406, epic #1405): items 1 and 3: the nickname beside the full name, and the search matches
  both (REG-008 items 6 and 7). Status back to accepted until the nickname build.
  2026-12-22: items 1 and 3 implemented on the server via #1412; the screen follows in #1414.
  2026-12-22: the nickname delivered on the screen by #1414; status to implemented.

### BUF-005 Clicking a player opens a popup that confirms another serving
- **Status:** implemented
- **Delivered by:** #1090 (`apps/server/src/modules/buffet/routes.ts`, `service.ts`; test `apps/server/src/modules/buffet/__tests__/buffet-page.test.ts`; `apps/web/src/features/buffet/`; tests `apps/web/src/features/buffet/__tests__/BuffetPage.test.tsx`, `e2e/buffet-page.spec.ts`); several servings by #1252 (`service.ts`, `BuffetPlayerDialog.tsx`; tests `buffet-page.test.ts`, `BuffetPage.test.tsx`, `e2e/buffet-page.spec.ts`); the nickname in the popup's answer by #1412 (test `apps/server/src/modules/public/__tests__/signed-in-names.test.ts`) and in the popup by #1414 (`BuffetPlayerDialog.tsx`; test `e2e/player-nickname.spec.ts`); the event (item 7) by #1457 (`emitServing` in `confirmRefreshment`, `apps/server/src/modules/buffet/service.ts`; test `apps/server/src/modules/live/__tests__/serving-push.test.ts`)
- **Acceptance:**
  1. Clicking a row, or a decoded QR (BUF-009), opens a popup with the player's full name (and the nickname after it, as in BUF-004 item 1), every serving's time as
     `hh:mm` (in BUF-004's order, or "not received") and one Confirm button, shown whether or not the player already had food.
  2. Confirm sends a request id; the server always inserts a new row with `received_at` now, keeps the earlier rows,
     and the table and popup show the new time with the earlier ones. There is no limit per player.
  3. A confirm for a player who already had food is not refused: it adds another serving and never answers `409`.
  4. The same request id sent twice answers the first result (`200`) and leaves one new row and one audit entry
     (idempotent, ADR 0006); two different request ids for one player make two rows.
  5. A player id that is not a player of this tournament is `404`; a confirm without a buffet session is `401`.
  6. Each successful confirm writes an audit entry with the player id, the time and the server's name (BUF-002 item 4).
  7. A successful confirm issues `NOTIFY` on the tournament's buffet channel in the same transaction (LIV-011 item 1),
     so the player's open page shows its thank-you at once (SPN-010). A repeated request id (item 4) sends no second
     event.
- **History:** 2026-12-18: new, owner decision on epic #1088 (only once a `received_at`; reject another).
  2026-12-19: delivered by #1090.
  2026-12-19: changed, owner's answers on #1252, 2026-12-19: every confirm adds a serving with its own time, no limit;
  the `409 ALREADY_RECEIVED` answer for a second serving is gone (items 1 to 4).
  2026-12-19: delivered by #1252.
  2026-12-22: owner's decision (#1406, epic #1405): item 1's popup shows the nickname after the full name (REG-008 item 6).
  Status back to accepted until the nickname build.
  2026-12-22: item 1's nickname is in the server's answer via #1412; the popup follows in #1414.
  2026-12-22: the nickname delivered in the popup by #1414; status to implemented.
  2026-12-22: owner's change on #1453 (comment of 22 Dec 2026): item 7 added (the confirm's event, LIV-011). The
  repeat sending no second event settled by default, 2026-12-22. Status back to accepted until #1457.
  2026-12-22: item 7 delivered by #1457; status to implemented.

### BUF-006 The latest serving can be undone with confirmation, and is audited
- **Status:** implemented
- **Delivered by:** #1090 (`apps/server/src/modules/buffet/routes.ts`, `service.ts`; test `apps/server/src/modules/buffet/__tests__/buffet-page.test.ts`; `apps/web/src/features/buffet/`; tests `apps/web/src/features/buffet/__tests__/BuffetPage.test.tsx`, `e2e/buffet-page.spec.ts`); latest serving only by #1252 (`service.ts`, `BuffetPlayerDialog.tsx`; tests `buffet-page.test.ts`, `BuffetPage.test.tsx`, `e2e/buffet-page.spec.ts`); the event (item 5) by #1457 (`emitServing` in `undoRefreshment`, `apps/server/src/modules/buffet/service.ts`; test `apps/server/src/modules/live/__tests__/serving-push.test.ts`)
- **Acceptance:**
  1. A player with at least one serving shows an Undo action in the popup; it asks "are you sure" (a second explicit
     tap) before sending anything.
  2. Confirmed undo removes only the latest serving's row (the newest `received_at`, BUF-003; Default: a tie removes
     one of the tied rows only); the earlier servings stay. When it was the only one, the player shows "not received" again. The player can be confirmed again.
  3. Undo of a player who has no row is `404` and changes nothing; undo without a buffet session is `401`. The same
     request id sent twice answers the first result (`200`), removes no further row and writes no second audit entry
     (ADR 0006).
  4. Each undo writes an audit entry with the player id, the time the removed serving had been received and the
     server's name.
  5. A successful undo issues `NOTIFY` on the tournament's buffet channel in the same transaction (LIV-011 item 1),
     so an open thank-you on the player's page closes (SPN-010 item 6). A repeated request id (item 3) sends no
     second event.
- **History:** 2026-12-18: new, owner decision on epic #1088 (undo with confirmation, audited).
  2026-12-19: delivered by #1090.
  2026-12-19: changed, owner's answers on #1252, 2026-12-19: undo removes only the latest serving (items 1, 2 and 4);
  item 3's idempotent repeat recorded; item 2's tie rule settled by default, 2026-12-19.
  2026-12-19: delivered by #1252.
  2026-12-22: owner's change on #1453 (comment of 22 Dec 2026): item 5 added (the undo's event, LIV-011). The repeat
  sending no second event settled by default, 2026-12-22. Status back to accepted until #1457.
  2026-12-22: item 5 delivered by #1457; status to implemented.

### BUF-007 Two routes by player id accept only a buffet session
- **Status:** implemented
- **Delivered by:** #1090 (`apps/server/src/modules/buffet/routes.ts`, `service.ts`; test `apps/server/src/modules/buffet/__tests__/buffet-page.test.ts`); serving times by #1252 (`service.ts`; test `buffet-page.test.ts`)
- **Acceptance:**
  1. Exactly two routes take a player id from a buffet session: look up one player (`GET
     /api/buffet/t/<id>/players/<playerId>`) and confirm that player (`POST` on it, BUF-005). Undo (BUF-006) acts on
     the same player id and is accepted only in a buffet session too.
  2. Both return only the full name, the received flag and the serving times (BUF-004 item 1). Neither returns the personal-link token
     or hash, sex, age, contact, division, matches or standing.
  3. Without a buffet session, with a referee or admin cookie only, or with a session of another tournament, every one
     of these routes answers `401`, whatever the id.
  4. The player id is never accepted on any other route of a signed-out or non-buffet visitor, and it opens no player
     page, match, standing or personal view: knowing the id (it is public, in `apps/server/src/modules/public/schemas.ts`)
     gives nothing beyond item 1.
- **History:** 2026-12-18: new, owner decision on epic #1088 (reuse the player's existing id, no new column; it works
  only inside a signed-in buffet session). The id is already public, so a shared or screenshotted QR gives a person
  without the buffet PIN nothing.
  2026-12-19: delivered by #1090.
  2026-12-19: item 2 follows BUF-004 (all serving times, not one received time), owner's answers on #1252, 2026-12-19.
  2026-12-19: delivered by #1252.

### BUF-008 The player card shows a QR code that encodes the player's id
- **Status:** implemented
- **Delivered by:** #1092 (`apps/web/src/features/player/PlayerQrCard.tsx` on `PlayerPage.tsx`; the id comes in the
  `player.id` field of `GET /api/player?token=`, `apps/server/src/modules/public/player-page.ts`; tests
  `apps/web/src/features/player/__tests__/PlayerQrCard.test.tsx`, `PlayerPage.test.tsx`, `e2e/player-page.spec.ts`); item 6 by #1395 (SPN-010),
  the card kept under the popup by #1455 (`PlayerBuffetCard.tsx`; tests `__tests__/PlayerThanks.test.tsx`, `e2e/player-thanks.spec.ts`)
- **Acceptance:**
  1. The player page (the personal link page, REG-003) shows a card "Tvoj QR kód" with a QR code large enough to scan
     from a phone screen, and a hint to raise the screen brightness.
  2. The QR payload equals the player's existing id exactly (nothing more: no URL, no name, no token, no tournament
     data); a test decodes it and compares. It never contains the personal-link token or its hash.
  3. The QR is generated in the browser from the id the player page already has; no new player column and no new
     server route are added for it.
  4. If the id is not available (the page failed to load) no QR is drawn and the card shows an error state, never a
     code built from other data.
  5. The public pages (DSH-006) never show the QR card; only the player's own personal-link page does (PRV-001).
  6. After a confirmed serving a thank-you popup opens over the page and the card stays underneath: SPN-010.
- **History:** 2026-12-18: new, owner decision on epic #1088. Payload settled as the bare id, settled by default,
  2026-12-18. 2026-12-19: delivered by #1092; the player page's answer had no id, so `GET /api/player?token=` now
  carries the player's own (already public) id; no new column or route (item 3). Item 2's check compares the drawn
  modules with a reference encoding of the bare id; a camera decode comes with BUF-009.
  2026-12-22: owner's decision (#1387, epic #1386): item 6 refers to the thank-you (SPN-010). Status back to accepted until its
  build. 2026-12-22: item 6 delivered by #1395.
  2026-12-22: owner's change on #1453 (comment of 22 Dec 2026): item 6, the card is never replaced; the thank-you is
  a popup over it (SPN-010). Status back to accepted until #1455. 2026-12-22: item 6 delivered by #1455.

### BUF-009 The buffet page scans the player's QR code
- **Status:** implemented
- **Delivered by:** #1091 (`apps/web/src/features/buffet/BuffetScanner.tsx`, `qr-decode.ts`; the `jsqr` dependency;
  tests `apps/web/src/features/buffet/__tests__/BuffetScanner.test.tsx`, `qr-decode.test.ts`, `BuffetPage.test.tsx`,
  `e2e/buffet-page.spec.ts`)
- **Acceptance:**
  1. A scan button on the buffet page opens the phone camera (HTTPS, WebKit phone); a decoded QR holding a player id
     opens the same lookup (BUF-007) and popup (BUF-005) as a search click, straight away.
  2. An id that is not a player of this tournament (`404`) or text that is not an id shows a clear "unknown code"
     state; nothing is confirmed.
  3. If camera permission is denied or no camera exists, the page shows the search instead and says so; the page stays
     usable.
  4. The decoder is the browser `BarcodeDetector` where available, with a library only as the fallback; any new
     dependency lands in its own PR, never in parallel with another PR adding a dependency or editing `app.ts`. The
     choice is recorded under *Decisions taken* in that PR.
  5. A scan does not call any route beyond BUF-007 and sends nothing outside the app; the camera stream stops when the
     scanner closes.
- **History:** 2026-12-18: new, owner decision on epic #1088. Item 4 is the epic's own constraint on the dependency.
  2026-12-19: delivered by #1091: `BarcodeDetector` where it reads QR codes, otherwise `jsqr` (Apache-2.0, loaded only
  then); the camera is the back one (`facingMode: environment`).

### BUF-010 Horizontal escalation between buffet servers is accepted
- **Status:** implemented
- **Delivered by:** #1090 (`apps/server/src/modules/buffet/routes.ts`, `service.ts`; test `apps/server/src/modules/buffet/__tests__/buffet-page.test.ts`)
- **Acceptance:**
  1. Any signed-in buffet session of a tournament can look up, confirm and undo any player of that tournament; there
     is no per-server limit.
  2. The accountability for it is the typed name in the audit log (BUF-002 item 4), not an access check.
  3. The acceptance ends at the tournament: a buffet session cannot read or change another tournament's players or
     refreshments (`401`, BUF-002 item 5).
- **History:** 2026-12-18: recorded as an owner decision on epic #1088: a village tournament where people know who is
  who; any buffet server may confirm any player.
  2026-12-19: delivered by #1090.

### BUF-011 A browser holds one PIN role at a time
- **Status:** implemented
- **Delivered by:** #1089 (`modules/buffet/routes.ts`, `modules/scoring/auth.ts`)
- **Acceptance:**
  1. Signing in as a buffet server in a browser that holds a referee session replaces that referee session, and
     signing in as a referee replaces a buffet session: afterwards only the newer role's cookie is valid in that
     browser, and the replaced role's next request answers `401`.
  2. Replacement happens only after the new PIN is accepted; a wrong PIN leaves the current session untouched.
  3. The admin session (Better Auth) is separate and is neither ended nor replaced by either PIN sign-in.
  4. The replacement is per browser only; other devices' sessions are not affected.
- **History:** 2026-12-18: new, owner decision on epic #1088 ("that session is scrambled and changed").
