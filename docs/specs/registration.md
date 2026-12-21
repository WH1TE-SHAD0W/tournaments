# Spec: registration

- **Module:** public QR registration and the player's personal link; `apps/server/src/modules/registration`, `apps/web/src/features/registration` · **Prefix:** REG · **Epic:** #17, #18
- **Intent:** `context.md` §2, §4 item 1, §6 · **ADRs:** 0007, 0009 · **Design:** `docs/02-flows.md` (Registration)

## Purpose
Players register themselves by scanning a QR code, with no login, into one shared pool; the admin
can add anyone by hand. Each player gets a personal link that shows their group, matches and calls.

## Requirements

### REG-001 Registration opens and closes with a window
- **Status:** implemented
- **Delivered by:** item 1, the window panel on the setup screen: #244 (`apps/web/src/features/setup/RegistrationPanel.tsx`); items 2 and 3, the public form, its closed page and its refusals: #309 (`apps/server/src/modules/registration/routes.ts`, `apps/web/src/features/registration/PlayerRegistration.tsx`); item 4, a new key for each opening: #612 (`apps/server/src/modules/tournament/service.ts`); item 5 on the server (`/api/public/t/<id>/register`, a key checked against its own tournament only): #1027 (`apps/server/src/modules/registration/registration-key.ts`, `routes.ts`); item 1's `/t/<id>/register?t=<key>` address and the form under it: #1030 (`apps/web/src/features/setup/registration-model.ts`); the keyless window of #1226 (all items: no key made, returned or checked, an old `?t=` ignored, the stable `/t/<id>/register` QR always shown and faded while closed, `registrationOpen` on the public summary) by #1238 (`apps/server/src/modules/registration/routes.ts`, `registration-key.ts`, `apps/server/src/modules/tournament/service.ts`, `apps/server/src/modules/public/service.ts`, `apps/web/src/features/setup/RegistrationPanel.tsx`)
- **Acceptance:**
  1. Each tournament has one stable registration address, `/t/<id>/register`, with no key or other secret in it. The
     admin's setup screen always shows its QR code, its short URL and the print view, whenever the screen is opened
     (also after a reload and while the window is closed); while the window is closed the QR is marked inactive and
     the text says registration is closed.
  2. The form loads and accepts a submission only while the window is open. Opening and closing the window is the only
     gate: there is no key. A `?t=` parameter (on links printed before this change) is ignored, so the same form opens.
  3. When the admin closes the window, registration stops at once: the page says registration is closed and a
     submission is refused (`403`).
  4. Reopening the window opens the same address again; nothing has to be printed anew.
  5. Each tournament has its own window. A tournament's form (`/t/<id>/register`,
     `POST /api/public/t/<id>/register`) registers into that tournament only, and only while that tournament's window
     is open.
  6. The public tournament summary (`GET /api/public/t/<id>/tournament`, PLT-002) says whether the window is open, as
     a yes or no only (`registrationOpen`).
- **History:** 2026-12-14: imported from Product Spec v0.3 §4.1, §4.4. Item 4 settled by default
  (a new key per window keeps a leaked link from reopening registration).
  2026-12-18: owner's decision (multi-tournament platform): item 1's URL moves under `/t/<id>/`; item 5 added (a window
  and key per tournament). Back to `accepted` so the change is built and tested again. 2026-12-18: item 1's address under `/t/<id>/` delivered by #1030.
  2026-12-19: owner's decision (#1226): the window key is dropped. The QR code and short URL point to the stable
  `/t/<id>/register`, which the setup screen always shows (also after a reload and while closed, marked inactive);
  opening and closing the window is the only gate; an old `?t=` is ignored and the stale-key refusal is removed.
  Items 1 to 5 rewritten, item 6 added, so a visitor can register from the header's "Registrácia" button
  (DSH-012 item 6). Turnstile, the per-address limit (REG-002 item 4, PLT-004) and the cap and waitlist (REG-005)
  are unchanged.
  2026-12-19: items 1 to 6 delivered by #1238.

### REG-002 The registration form collects only what is needed
- **Status:** implemented
- **Delivered by:** #144; item 1 (the optional phone and email fields): #713 (server), #308 (form); item 2 (the data-use notice, its purposes, retention and deletion link): #307; item 4's try-later page: #309
- **Acceptance:**
  1. The form asks for name, age and sex; phone or email appear only if the admin enabled them, and
     are optional.
  2. The form states why the data is collected, that names and results are kept for the tournament
     history, and how to ask for deletion.
  3. A submission without a valid Cloudflare Turnstile token is refused.
  4. Submissions are rate-limited per IP address, counted in Postgres (PLT-004); over the limit the
     page says to try again later (`429`).
  5. Name is required (1–80 characters after trimming), age is a whole number from 4 to 100, sex is
     one of the listed options; invalid input is refused with the field named.
  6. When the age entered is under 16 (the age of digital consent in Slovakia), the form shows a
     required checkbox confirming that a parent or guardian is registering the player; a submission
     without it is refused with the field named.
- **Default:** phone and email are used only to contact the player about the tournament, are visible to
  the admin only and are removed after the event (PRV-003). Limits: phone 6 to 20 characters (digits,
  spaces, `+`, `-` and brackets), email at most 254 characters; a blank value counts as absent.
- **History:** 2026-12-14: imported from Product Spec v0.3 §4.1, §4.3. Item 5 limits settled by
  default. 2026-12-14: owner's answer to `context.md` §8 item 2 (#40, option a): item 6 added.
  2026-12-17: contact fields settled by default (#713, #308): their purpose and limits as above, off unless the
  admin turns them on, and a field that is off is refused with its name.
  2026-12-18: the deletion contact is a link to skstvo.sk (owner's answer on #307).

### REG-003 A registered player gets a personal link
- **Status:** accepted
- **Delivered by:** items 1 and 2 by #144 and #333; items 3 and 4 on the server by #313 (`GET /api/player?token=`); item 4's page by #330; item 3, the player view, by #331; item 5 on the server (`GET /api/public/t/<id>/player?token=`): #1027; item 1's `/t/<id>/player?token=` link and item 5 in the browser (the link is kept per tournament, `apps/web/src/lib/personal-link.ts`): #1030
- **Acceptance:**
  1. On submit the player sees a confirmation page with a personal link
     `/t/<id>/player?token=<token>` under the tournament they registered for,
     shown as a URL and a QR code, and the link is stored in the browser.
  2. The token is 128 bits of randomness; only its hash is stored.
  3. The link opens the player view (DSH-006): group, matches, table calls, and a banner when called
     (TAB-005).
  4. An unknown or deleted token shows a neutral "link not valid" page (`404`) that reveals nothing.
  5. A token works only under its own tournament: under another tournament's `/t/<id>/` it shows
     the same "link not valid" page (`404`).
- **History:** 2026-12-14: imported from Product Spec v0.3 §4.1 and `docs/02-flows.md`.
  2026-12-18: owner's decision (multi-tournament platform): item 1's link moves under `/t/<id>/`; item 5 added. Back to
  `accepted` so the change is built and tested again. 2026-12-18: item 1's link and item 5 in the browser delivered by #1030.

### REG-004 Duplicates are flagged for the admin
- **Status:** accepted
- **Delivered by:** AC1 by #312; AC2 "admin sees flagged pairs" by #328, "merge" by #348 and its screen by #371 (delete waits for #372); AC3 (the shared-name warning) by #837
- **Acceptance:**
  1. A registration with the same name (compared ignoring case and diacritics), the same age and the same sex as an existing
     player of the tournament is accepted but flagged as a possible duplicate. A record without an age or a sex is never a possible duplicate.
  2. The admin sees flagged pairs and can merge them (keeping one record, with the other's matches,
     if any) or delete one (PRV-004).
  3. The admin is warned about players who share a name (compared ignoring case, diacritics and extra
     spaces), whatever their age and sex. Each listed player shows age, sex, division and registration
     time and has a button that opens the edit form, so the admin can change a name (for example
     "Martin Čulák ml."). The warning goes away by itself once the names differ; it never blocks anything
     and changes no name by itself. Withdrawn players do not count. It stays separate from the possible
     duplicates of item 1.
- **Default:** (item 2, merging, #348; the one-button screen and the rule of item 1, 2026-12-17) Two different people can share a name, an age and a sex, so a pair is never merged by itself: the admin presses one merge button per pair. The confirmation shows both records; the earlier registration is preset to stay and the admin can swap them there. Nothing is deleted before the confirmation. The kept record's own data wins (name, age, sex, contact, personal link). The other record is deleted, and with it its personal link. Its group place and matches move to the kept player; a moved match gets a new version but keeps its `updatedAt`, so a called match's no-show timer (SCO-011) does not restart. Only a possible duplicate (item 1: same name ignoring case and diacritics, same age, same sex) can be merged; any other pair is refused with `NOT_A_DUPLICATE`, and a typo is fixed with the edit form first. Refused with `409` and a reason (plus the ids of the matches in the way): `PLAYER_IN_PLAY` (a match in play or under a live referee lock, `MATCH_ALREADY_LIVE`); `BOTH_IN_GROUPS`; `GROUP_LOCKED` (the removed player is in a locked group; the kept player's own locked group is left alone); `DIVISIONS_DIFFER` (only when the removed player has a place or matches); `FINAL_PLACING_SET` (the removed player has a final placing); `KEPT_PLAYER_NOT_ACTIVE` (the kept player is not active while the removed one is active or has a place or matches); `MATCH_CONFLICT` (a moved match would give the kept player a match against himself, against the same opponent twice, or two matches in one round). Audit entries about the removed player lose their copies of his data; other audit entries that name his id keep their content with that id replaced by the kept id; a tie draw that names him is dropped; stored request replies that mention him are cleared; one audit entry with ids and counts only is written. Tables that show a moved match, their queues, the standings and the bracket are refreshed with live events.
- **History:** 2026-12-14: imported from Product Spec v0.3 §4.1. Comparison rule in item 1 settled by default.
  2026-12-17: merging settled by default (#348).
  2026-12-17: owner: a possible duplicate needs the same name, age and sex, since same names are common; never merged automatically; one button to merge.
  2026-12-17: owner: the admin is warned about players who share a name (#837).

### REG-005 Player cap, waitlist and approval mode
- **Status:** implemented
- **Delivered by:** #144; the cap, waitlist and approval mode settings on the setup screen: #245 (`apps/web/src/features/setup/RegistrationSettingsPanel.tsx`); item 1's "registration full" page: #309; item 2's accepting: #327; item 3, the status on the confirmation page: #332; item 2's review screen (the waiting players, accept and refuse): #347
- **Acceptance:**
  1. The admin can set a player cap; with a waitlist enabled, registrations past the cap get status
     `waitlist`, otherwise they are refused with a "registration full" message.
  2. In approval mode, new registrations get status `pending` and join the pool only when the admin
     accepts them. The default is instant entry (`active`).
  3. The player's confirmation page says which status they have.
- **History:** 2026-12-14: imported from Product Spec v0.3 §4.3.
  2026-12-17: **Default:** accepting a pending or waitlisted player (#327): refused when the cap is full (`REGISTRATION_FULL`; the admin raises the cap first), when the player is withdrawn (`INVALID_STATE`); an already active player is returned unchanged. 2026-12-17: **Default:** the review of the waiting players (#347) lists pending and waitlisted players, oldest registration first; a refusal there uses the withdraw dialog, worded for a player who was never in the pool.

### REG-006 Everyone goes into one shared pool
- **Status:** implemented
- **Delivered by:** #144 (item 3); items 1 and 2 on the server by #1317 (the latest phase on registration, import and accept; a start leaves the window open; `apps/server/src/modules/divisions/__tests__/phases.test.ts`), and on the screen by #1333 (a new player counts by the phase's age ranges, `countByRange`; the start confirmation no longer says it closes registration; `apps/web/src/features/divisions/__tests__/timeline-model.test.ts`, `__tests__/DivisionStages.test.tsx`)
- **Acceptance:**
  1. A new player has no division (the pool) and is in the latest phase (DIV-012). Their division
     follows the phase's age ranges (DIV-001 item 7) and is fixed when that division starts (DIV-004
     item 3), or when the admin moves them by hand.
  2. The pool and registration stay open while divisions are running; starting a division does not
     close registration (DIV-004 item 3).
  3. The system never places a late registrant into a division whose groups exist; only the admin
     does, by hand.
- **History:** 2026-12-14: imported from Product Spec v0.3 §4.4. 2026-12-20: owner's decision on
  #1317, 2026-12-20: items 1 and 2 changed: the suggestion is gone (DIV-002 retired), a player's
  division follows the phase's age ranges and is fixed at the division's start, and starting a
  division leaves registration open. Status back to accepted. 2026-12-20: items 1 and 2 implemented via #1317 and #1333;
  status implemented.

### REG-007 The admin adds, edits, withdraws and imports players
- **Status:** implemented
- **Delivered by:** item 1 (add, edit and withdraw) by #270 and #290, the audit actor being the signed-in admin (AC3, #290); item 2 by the preview #329, the saving #349 and the import screen #373 (`apps/web/src/features/players/ImportDialog.tsx`); item 3, the audit entries of every change, by #270, #290 and #349; item 4 by #1326 (ADM-019 item 2)
- **Acceptance:**
  1. The admin can add a player by hand (source `admin`), edit any field, and withdraw a player
     (status `withdrawn`, effects in DIV-009).
  2. The admin can bulk-import players from a CSV file or a pasted list (one player per line: name,
     age, sex); the preview shows each row as valid, invalid (with the reason) or a possible
     duplicate before anything is saved.
  3. Every add, edit, withdrawal and import writes an audit entry.
  4. The import accepts an optional fourth cell "Klub" (`áno` or `nie`, `ano` accepted, empty is `nie`) that sets
     the club-player mark (ADM-018); an unknown value makes the row invalid (ADM-019 item 2).
- **History:** 2026-12-14: imported from Product Spec v0.3 §4.2. Pasted-list format settled by default.
  2026-12-14: owner's answer to `context.md` §8 item 3 (#41, option a): players cannot edit or
  withdraw their own registration; they ask at the desk and the admin does it here.
  2026-12-17: **Default:** import preview details settled by default (REG-007 AC2). Sex values accepted,
  ignoring case and diacritics: M, muž, male (M); F, Ž, žena, female (F); other, iné, neuvádzať
  (other); anything else is invalid. At most 500 rows and 100,000 characters per import. A row equal to an earlier row of
  the same file (same name, age and sex under the REG-004 rule) is a possible duplicate, still importable.
  2026-12-17: **Default:** saving an import (#349): all rows in one transaction, one audit entry with counts only. The player cap applies as for a player added by hand: past it rows go to the waitlist when it is enabled, otherwise they are not imported (`REGISTRATION_FULL`). Rows under 16 are invalid (`PARENT_CONFIRMATION_REQUIRED`) unless the admin confirms parent or guardian agreement for the whole import. A repeated request id imports nothing twice.
  2026-12-17: **Default:** editing a player (#753, #327): an edit never changes the division (a different `divisionId` is refused, `VALIDATION_ERROR` on field `divisionId`; moving is the move action, and the spec asks for no way back to the pool) and never activates a pending or waitlisted player (`status: active` is refused, `INVALID_STATE`; accept does that).
  2026-12-17: **Default:** an edit that lowers a player's age below 16 needs no new parent or guardian confirmation; the desk handles it. The edit form does not ask for the checkbox (only the add form does, REG-002 AC1), and the stored answer is not changed by an edit (#270).
  2026-12-17: **Default:** an edit refuses `status: withdrawn` (only the withdraw route withdraws: it walks over the unplayed matches and writes its audit, `INVALID_STATE`, field `status`), and a withdrawn player becomes `active` only while he has no group place (`INVALID_STATE`, field `status`) (#292).
  2026-12-18: **Default:** settled by default (#763): an edit treats an age, sex, phone or email sent back as stored (empty after the event, PRV-003, and ignoring outer spaces) as unchanged and neither checks nor writes it; a changed age or sex meets the add form's limits (4 to 100; M, F or other), and an edit cannot empty a stored age or sex (`VALIDATION_ERROR`, field `age` or `sex`; removing them is PRV-003's action). An edit locks the player row first, so a withdrawal or accept made at the same moment is never overwritten (REG-005).
  2026-12-20: owner's review of the club-player user stories, 2026-12-20 (#1326): item 4 added (ADM-019 item 2). Status back to accepted until #1326's build.
  2026-12-20: item 4 delivered by #1326; status back to implemented.
