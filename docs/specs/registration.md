# Spec: registration

- **Module:** public QR registration and the player's personal link; `apps/server/src/modules/registration`, `apps/web/src/features/registration` · **Prefix:** REG · **Epic:** #17, #18, #1405
- **Intent:** `context.md` §2, §4 item 1, §6 · **ADRs:** 0007, 0009 · **Design:** `docs/02-flows.md` (Registration)

## Purpose
Players register themselves by scanning a QR code, with no login, into one shared pool; the admin
can add anyone by hand. Each player gets a personal link that shows their group, matches and calls.

## Requirements

### REG-001 Registration opens and closes with a window
- **Status:** implemented
- **Delivered by:** item 1, the window panel on the setup screen: #244 (`apps/web/src/features/setup/RegistrationPanel.tsx`); items 2 and 3, the public form, its closed page and its refusals: #309 (`apps/server/src/modules/registration/routes.ts`, `apps/web/src/features/registration/PlayerRegistration.tsx`); item 4, a new key for each opening: #612 (`apps/server/src/modules/tournament/service.ts`); item 5 on the server (`/api/public/t/<id>/register`, a key checked against its own tournament only): #1027 (`apps/server/src/modules/registration/registration-key.ts`, `routes.ts`); item 1's `/t/<id>/register?t=<key>` address and the form under it: #1030 (`apps/web/src/features/setup/registration-model.ts`); the keyless window of #1226 (all items: no key made, returned or checked, an old `?t=` ignored, the stable `/t/<id>/register` QR always shown and faded while closed, `registrationOpen` on the public summary) by #1238 (`apps/server/src/modules/registration/routes.ts`, `registration-key.ts`, `apps/server/src/modules/tournament/service.ts`, `apps/server/src/modules/public/service.ts`, `apps/web/src/features/setup/RegistrationPanel.tsx`); item 7 by #1393 (SPN-007)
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
  7. The sponsors card at the bottom of the registration page: SPN-007.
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
  2026-12-22: owner's decision (#1387, epic #1386): item 7 refers to the sponsors card (SPN-007). Status back to accepted
  until its build.
  2026-12-22: item 7 delivered by #1393.

### REG-002 The registration form collects only what is needed
- **Status:** implemented
- **Delivered by:** #144; item 1 (the optional phone and email fields): #713 (server), #308 (form); item 2 (the data-use notice, its purposes, retention and deletion link): #307; item 4's try-later page: #309; item 3, the Turnstile widget following the form when it is left and reopened (`PlayerRegistration.tsx`, tests `turnstile-widget.test.tsx`): #1529, #1530; item 3, the message when the Turnstile script cannot load (tests `turnstile-widget.test.tsx`, `e2e/registration-states.spec.ts`): #1531; item 3, the loading text and the message when the script hangs (same tests): #1576; item 3, the server's 5-second limit on the check (`turnstile.ts`, test `apps/server/src/lib/silent-failures.test.ts`): #1558; the decoration under the facts, the rally with a smash (tests `rally-graphic.test.tsx`, `e2e/registration-rally.spec.ts`): #1652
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
- **Default:** the server waits at most 5 seconds for Cloudflare to check a token (item 3); with no answer by then the
  submission is refused like a failed check, and the log has an outage warning.
- **Default:** phone and email are used only to contact the player about the tournament, are visible to
  the admin only and are removed after the event (PRV-003). Limits: phone 6 to 20 characters (digits,
  spaces, `+`, `-` and brackets), email at most 254 characters; a blank value counts as absent.
- **Default:** when the Turnstile script cannot load (item 3), the form shows its "could not load" message
  ("Registrácia ešte nie je pripravená…") with "Skúsiť znova" in place of the check, sending is off, and trying
  again loads the script without a page reload, keeping what was typed. Until the check appears, its place says
  "Načítava sa overenie proti robotom…". A script that has not arrived after 10 seconds, or a check that cannot be
  drawn, counts as "could not load"; if the script arrives later after all, the check replaces the message.
- **Default:** the decoration beside the form (the box under the facts) is a table seen from above with white edge lines,
  a centre line and the net, and a ball in a looping rally: three shots cross the net, the fourth is a smash that hits
  hard, flies off the table and fades, and the rally starts again (about 4 s a loop). It is decoration only
  (`aria-hidden`), keeps the box's size, uses the theme's colours in both themes, and stands still when the device asks
  for reduced motion (owner's choice of variant C from the prototype, 2026-12-29, #1652).
- **History:** 2026-12-14: imported from Product Spec v0.3 §4.1, §4.3. Item 5 limits settled by
  default. 2026-12-14: owner's answer to `context.md` §8 item 2 (#40, option a): item 6 added.
  2026-12-17: contact fields settled by default (#713, #308): their purpose and limits as above, off unless the
  admin turns them on, and a field that is off is refused with its name.
  2026-12-18: the deletion contact is a link to skstvo.sk (owner's answer on #307).
  2026-12-24: the form's answer to a Turnstile script that cannot load, settled by default, 2026-12-24 (#1531).
  2026-12-24: the loading text and the 10-second wait for the Turnstile script settled by default, 2026-12-24 (#1576).
  2026-12-24: the server's 5-second limit on the Turnstile check settled by default (#1558). 2026-12-29: owner's request (#1652): the
  registration page's decoration is the looping rally with a smash (variant C), settled as a Default.

### REG-003 A registered player gets a personal link
- **Status:** implemented
- **Delivered by:** items 1 and 2 by #144 and #333; items 3 and 4 on the server by #313 (`GET /api/player?token=`); item 4's page by #330; item 3, the player view, by #331; item 5 on the server (`GET /api/public/t/<id>/player?token=`): #1027; item 1's `/t/<id>/player?token=` link and item 5 in the browser (the link is kept per tournament, `apps/web/src/lib/personal-link.ts`): #1030; item 6 (the check-in message on the confirmation page, `RegistrationConfirmation.tsx`; tests `states.test.tsx`, `e2e/registration-states.spec.ts`): #1479; item 6's Default for the registration form's wording: #1520; item 2's encrypted copy by #1643 (`players.personal_token_encrypted`, migration 0032; test `personal-link.test.ts`)
- **Acceptance:**
  1. On submit the player sees a confirmation page with a personal link
     `/t/<id>/player?token=<token>` under the tournament they registered for,
     shown as a URL and a QR code, and the link is stored in the browser.
  2. The token is 128 bits of randomness. The server stores its hash, which is the only way a link is looked up, and an
     encrypted copy, which only the admin's "Odkaz a QR" reads (REG-007 item 13, PRV-005 item 1). It never stores the
     token readable.
  3. The link opens the player view (DSH-006): group, matches, table calls, and a banner when called
     (TAB-005).
  4. An unknown or deleted token shows a neutral "link not valid" page (`404`) that reveals nothing.
  5. A token works only under its own tournament: under another tournament's `/t/<id>/` it shows
     the same "link not valid" page (`404`).
  6. The confirmation page of a confirmed registration (status `active`) tells the player to check in at the start:
     heading "Nezabudni sa prihlásiť na mieste", text "Keď prídeš na turnaj, nahlás sa menom u organizátora. Kto sa
     nenahlási pred začiatkom svojej kategórie, nebude zaradený do skupiny." Default: it is not shown for the statuses
     `waitlist` and `pending`, nor when the status is not known (after a reload). Default: the page no longer says the
     player is in the draw ("Si v žrebe", "V žrebe"), which is true only after the check-in (ADM-021); it says
     "Prihláška potvrdená". Default (#1520): the registration form does not say it either; its first fact
     reads "Tri údaje a prihláška je hotová. Na mieste sa nahlás u organizátora."
- **History:** 2026-12-14: imported from Product Spec v0.3 §4.1 and `docs/02-flows.md`.
  2026-12-18: owner's decision (multi-tournament platform): item 1's link moves under `/t/<id>/`; item 5 added. Back to
  `accepted` so the change is built and tested again. 2026-12-18: item 1's link and item 5 in the browser delivered by #1030.
  2026-12-24: owner's decision (#1476, epic #1475): item 6 added (the check-in message). Its
  wording, when it is hidden and the "Prihláška potvrdená" status text settled by default, 2026-12-24. 2026-12-24: item 6 delivered by #1479. 2026-12-24: the form's wording
  (#1520) settled by default.
  2026-12-25: owner's decision, 2026-12-25 (#1643, "yes the link is stored and can be opened it is public info anyways and only the
  admin can show that link again"): item 2 adds the encrypted
  copy. Status back to accepted until #1643's build.
  2026-12-25: item 2's encrypted copy delivered by #1643; status implemented.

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
- **Delivered by:** #144; the cap, waitlist and approval mode settings on the setup screen: #245 (`apps/web/src/features/setup/RegistrationSettingsPanel.tsx`); item 1's "registration full" page: #309; item 2's accepting: #327; item 3, the status on the confirmation page: #332; item 2's review screen (the waiting players, accept and refuse): #347; item 1 for a withdrawn player made active again: #1603 (`editPlayer`, `assertPlaceUnderCap`; test `reactivate-player.test.ts`)
- **Acceptance:**
  1. The admin can set a player cap; with a waitlist enabled, registrations past the cap get status
     `waitlist`, otherwise they are refused with a "registration full" message.
  2. In approval mode, new registrations get status `pending` and join the pool only when the admin
     accepts them. The default is instant entry (`active`).
  3. The player's confirmation page says which status they have.
- **Default:** a withdrawn player is made active again (REG-007) only while the cap has room, as when a waiting player is
  accepted; otherwise it is refused (`REGISTRATION_FULL`) and nothing changes: the admin raises the cap first.
  This holds with the waitlist on too: the player is not put on it.
- **History:** 2026-12-14: imported from Product Spec v0.3 §4.3.
  2026-12-17: **Default:** accepting a pending or waitlisted player (#327): refused when the cap is full (`REGISTRATION_FULL`; the admin raises the cap first), when the player is withdrawn (`INVALID_STATE`); an already active player is returned unchanged. 2026-12-17: **Default:** the review of the waiting players (#347) lists pending and waitlisted players, oldest registration first; a refusal there uses the withdraw dialog, worded for a player who was never in the pool.
  2026-12-24: reactivating a withdrawn player keeps to the cap, settled by default, 2026-12-24 (#1603).

### REG-006 Everyone goes into one shared pool
- **Status:** implemented
- **Delivered by:** #144 (item 3); items 1 and 2 on the server by #1317 (the latest phase on registration, import and accept; a start leaves the window open; `apps/server/src/modules/divisions/__tests__/phases.test.ts`), and on the screen by #1333 (a new player counts by the phase's age ranges, `countByRange`; the start confirmation no longer says it closes registration; `apps/web/src/features/divisions/__tests__/timeline-model.test.ts`, `__tests__/DivisionStages.test.tsx`); item 4 by #1669 (`latestPhase`; test `apps/server/src/modules/divisions/__tests__/pools.test.ts`)
- **Acceptance:**
  1. A new player has no division (the pool) and is in the latest phase (DIV-012). Their division
     follows the phase's age ranges (DIV-001 item 7) and is fixed when that division starts (DIV-004
     item 3), or when the admin moves them by hand.
  2. The pool and registration stay open while divisions are running; starting a division does not
     close registration (DIV-004 item 3).
  3. The system never places a late registrant into a division whose groups exist; only the admin
     does, by hand.
  4. A new player joins the normal pool; only the organiser puts a player into the SSTZ pool: DIV-015, ADM-022.
- **History:** 2026-12-14: imported from Product Spec v0.3 §4.4. 2026-12-20: owner's decision on
  #1317, 2026-12-20: items 1 and 2 changed: the suggestion is gone (DIV-002 retired), a player's
  division follows the phase's age ranges and is fixed at the division's start, and starting a
  division leaves registration open. Status back to accepted. 2026-12-20: items 1 and 2 implemented via #1317 and #1333;
  status implemented.
  2026-12-28: owner's decision (#1648, spec #1666): item 4 refers to the two pools. Status back to accepted until its
  build, after the event.
  2026-12-28: item 4 implemented via #1669; status implemented.

### REG-007 The admin adds, edits, withdraws and imports players
- **Status:** implemented
- **Delivered by:** item 1 (add, edit and withdraw) by #270 and #290, the audit actor being the signed-in admin (AC3, #290); item 2 by the preview #329, the saving #349 and the import screen #373 (`apps/web/src/features/players/ImportDialog.tsx`); item 3, the audit entries of every change, by #270, #290 and #349; item 4 by #1326 (ADM-019 item 2); items 5 and 6 on the server by #1410 (`readNameChoice` and `assertNicknameFree` in `apps/server/src/modules/registration/public-name.ts`, `markTakenNicknames` in `service.ts`; test `nickname.test.ts`); their screens by #1414 (`PlayerForm.tsx`, `ImportDialog.tsx`; tests `Nicknames.test.tsx`, `ImportClub.test.tsx`, `e2e/player-nickname.spec.ts`); item 7 by #1477 (`createPlayerInPool` in `service.ts`; test `arrived.test.ts`); a withdrawn player made active again (Default) by #1573 (`editPlayer` in `service.ts`; test `reactivate-player.test.ts`); items 8 to 12 by #1632 (`renewPersonalLink` in `service.ts`, `PersonalLinkDialogs.tsx`; tests `personal-link.test.ts`, `PersonalLink.test.tsx`, `e2e/admin-personal-link.spec.ts`); items 13 to 15 and the changes to items 8, 9 and 11 by #1643 (`showPersonalLink` in `service.ts`, `CurrentLinkDialog` in `PersonalLinkDialogs.tsx`; the same tests); item 16 by #1671 (`mapImportState` in `service.ts`; tests `club-players-admin.test.ts`, `ImportClub.test.tsx`)
- **Acceptance:**
  1. The admin can add a player by hand (source `admin`), edit any field, and withdraw a player
     (status `withdrawn`, effects in DIV-009).
  2. The admin can bulk-import players from a CSV file or a pasted list (one player per line: name,
     age, sex); the preview shows each row as valid, invalid (with the reason) or a possible
     duplicate before anything is saved.
  3. Every add, edit, withdrawal and import writes an audit entry.
  4. The import accepts an optional fourth cell "Klub" (`áno` or `nie`, `ano` accepted, empty is `nie`) that sets
     the club-player mark (ADM-018); an unknown value makes the row invalid (ADM-019 item 2).
  5. In the add and edit forms the admin sets, changes or clears the "Zobraziť meno verejne" choice and the nickname
     (REG-008), under the same rules (REG-008 items 1 and 2, the same `VALIDATION_ERROR` and `NICKNAME_TAKEN`
     refusals); each change writes an audit entry (item 3). A player added by hand defaults to the real name shown
     (`show_name` true, no nickname).
  6. The import accepts an optional nickname cell; a non-empty value sets `show_name` false and that nickname, an
     empty or missing one leaves the real name shown. The preview checks it by REG-008's rules: a row whose nickname
     breaks them is invalid with the reason `NICKNAME_INVALID` (length or blocklist) or `NICKNAME_TAKEN` (it equals an
     existing player's nickname or real name, or that of an earlier row of the same file), like the other import
     errors; the other rows are not affected. The nickname is the fifth cell (name, age, sex, "Klub",
     nickname), because the fourth is already "Klub" (item 4); a row with a nickname and no club mark leaves the
     fourth cell empty. The optional header row's fifth cell may read "Prezývka".
  7. A player added by hand is marked present at once; an imported player is not (ADM-021 item 4).
  8. Right after the admin adds a player by hand, whatever status the player got, the screen shows the player's personal
     link (the shape of REG-003 item 1) as text, as a QR code and with a copy button.
     It can be opened again with "Odkaz a QR" (item 13).
     It is not stored in the admin's browser (unlike REG-003 item 1): the browser's storage never holds its token.
  9. Each player in the list has the action "Nový odkaz". It makes a new personal link and shows it as in item 8. The
     old link stops working at once: it answers "link not valid" (`404`, REG-003 item 4), and only the new one opens
     the player's page.
     It is for a link that must stop working (for example, somebody else has it) and for one that cannot be shown (item 14).
     A player who was imported or lost their link gets it with "Odkaz a QR" (item 13), and the link they had keeps working.
  10. "Nový odkaz" is for the signed-in organiser of that tournament or a platform admin only (`401` without a console
      session, `403` for an organiser of another tournament), with validated input: a player id
      that is not a UUID, or a missing request id, gets `400` `VALIDATION_ERROR`. It works for a player of every
      status, a withdrawn one too. An unknown player, one of another tournament and one whose data was deleted (PRV-004)
      get `404`, and nothing changes. It writes an audit entry with the player's id, without the name, the link or
      its token. Made at the same moment as the player's deletion, it never leaves a deleted player with a working link;
      of two made at the same moment, only the one saved last works.
  11. For the admin the link is only in the first answer to an add or a "Nový odkaz" and in the answer of
      "Odkaz a QR" (item 13; PRV-005 item 10). The same request
      id sent again changes nothing and answers success without the link. The screen then says that the change is saved
      and that "Odkaz a QR" shows the link.
  12. A player cannot get a link or find their page by themselves: there is no public way to ask for one, and no public
      search or answer returns a personal link or opens a player's page by name. They ask at the desk.
  13. Each player in the list has the action "Odkaz a QR". It shows the player's current link as in item 8, without making a
      new one: the link keeps working. The link is read only when the action is pressed
      (`GET /api/admin/t/<id>/players/<player>/personal-link`, `Cache-Control: no-store`); no other answer about players
      holds it. Who may use it, for which players, and the refusals (`401`, `403`, `404`, and `400` for an id that is not a
      UUID) are those of "Nový odkaz" (item 10).
  14. A player whose link has no readable copy (the link was made or replaced by a version of the app without copies, the
      key in `.env` was changed, or the copy is damaged) gets `409` `LINK_COPY_UNAVAILABLE`, never an older link. The screen then says that the link cannot be shown and offers "Nový odkaz", with its
      confirmation (item 9). The player's old link keeps working until then.
  15. Each link shown with "Odkaz a QR" writes an audit entry with who, when and the player's id, without the name, the link
      or its token. A refused request writes none. The entry is saved before the link is sent; if it cannot be saved, no
      link is shown. Pressed at the same moment as the player's deletion, the action either shows the link before the
      deletion, which then cleans the entry too, or answers `404` and writes nothing.
  16. The import's fourth cell also accepts `sstz`: ADM-022 item 7.
- **Default:** a withdrawn player without a group place who is made active again (item 1) comes back like a new player: in the tournament's latest phase
  (DIV-012 item 1), in no division and not placed by hand; the arrival time is kept (ADM-021). Only while the player cap
  has room (REG-005).
- **Default:** items 8 and 9: the panel with the link asks the admin to let the player scan the QR code. It
  looks the same after an add, after "Nový odkaz" and with "Odkaz a QR", which stands before "Nový odkaz" in the player's
  row. The panel and the actions work on a phone (390×844). "Nový odkaz" asks first, with the text "Starý
  odkaz prestane fungovať.". A
  player's page that is already open with the old link shows "link not valid" the next time it loads its data; it is
  not told of the change, and until then its open live connection can still receive the times of the player's own
  servings (LIV-011). The result of an import shows no links, because there are too many at once; the admin uses "Odkaz a QR"
  for each player at the desk. "Nový odkaz" does not change the version of the player's record.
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
  2026-12-22: owner's decision (#1406, epic #1405, answer 8a): item 5 added (the nickname in the add and edit forms,
  audited, an admin-added player defaults to the real name shown) and item 6 added (the import's optional nickname
  cell, checked in the preview). Item 6's place as the fifth cell (the owner said "fourth column", but the fourth is
  "Klub", ADM-019 item 2) and its reason codes settled by default, 2026-12-22.
  2026-12-22: items 5 and 6 implemented on the server via #1410.
  2026-12-22: owner's answer on #1415 (question 2, option a): the nickname is the fifth cell, after "Klub"
  (item 6). Status back to accepted until the
  nickname build (#1408–#1414).
  2026-12-22: items 5 and 6 delivered on the console by #1414; status to implemented. **Default:** the edit form sends the
  choice and the nickname only when one of them changed; the import preview has its own column "Prezývka" (a dash when
  the row has none); settled by default, 2026-12-22.
  2026-12-24: owner's decision (#1476, epic #1475): item 7 added. Status back to accepted until
  #1477's build. 2026-12-24: item 7 delivered by #1477; status implemented.
  2026-12-24: what a withdrawn player made active again starts with, settled by default (#1573). 2026-12-24: that Default names the player cap (#1603).
  2026-12-25: owner's decision, 2026-12-25 (#1632): items 8 to 12 added (the link is shown once after an add; "Nový odkaz"
  replaces it; only the hash is kept; no self-service). Their Default, the refusals of item 10 and the answer to a
  repeated request id (item 11, which follows from keeping only the hash) settled by default, 2026-12-25. Status back to
  accepted until #1632's build.
  2026-12-25: items 8 to 12 delivered by #1632; status implemented.
  2026-12-25: owner's decision, 2026-12-25 (#1643, "yes the link is stored and can be opened it is public info anyways and only the
  admin can show that link again"): items 13 to 15 added, and
  items 8, 9 and 11 changed: a link is no longer shown only once. The error code, the place of the action and the rest of the
  Default settled by default, 2026-12-25. Status back to accepted until #1643's build.
  2026-12-25: items 13 to 15 and the changes to items 8, 9 and 11 delivered by #1643; status implemented.
  2026-12-28: owner's decision (#1648, spec #1666): item 16 refers to the three states. Status back to accepted until
  its build, after the event.
  2026-12-28: item 16 delivered by #1671; status implemented.

### REG-008 A player can be shown publicly under a nickname
- **Status:** implemented
- **Delivered by:** item 4 by #1408 (`players.show_name` and `players.nickname`, migration 0028; test `apps/server/src/modules/registration/__tests__/nickname-schema.test.ts`); the pure checks of items 2, 3, 10, 12 and 13 by #1409 (`nicknameProblem`, `nicknameKey`, `normaliseNickname` and `oddNicknameReason` in `packages/rules/src/nickname.ts`; test `nickname.test.ts`); items 12 and 15 by #1454 (the vendored lists, licences and exclusions in `packages/rules/vendor/nickname-words/`, generated into `packages/rules/src/nicknameWordList.ts` by `scripts/nickname-words.mjs`, matched by `foldNicknameWords` and `nicknameProblem` in `nickname.ts`; tests `nickname.test.ts`, `scripts/nicknameWords.test.ts`); the server side of items 1, 2, 9, 10 and 14 by #1410 (`apps/server/src/modules/registration/public-name.ts`, `delete.ts`; test `nickname.test.ts` in its `__tests__`); item 5, the public search of item 7, and items 8 and 11 for public answers by #1411 (`publicNameSql` in `public-name.ts`; tests `apps/server/src/modules/public/__tests__/public-name.test.ts`, `public-routes-walk.test.ts`); the server side of items 3, 6 and 7 by #1412 (`nickname` in the referee, buffet and console answers, `oddNickname` in the players list, `apps/server/src/modules/public/console-reads.ts`; test `apps/server/src/modules/public/__tests__/signed-in-names.test.ts`); the form's side of items 1, 2, 12 and 14 by #1413 (`apps/web/src/features/registration/PlayerRegistration.tsx`, `RegistrationConfirmation.tsx`; tests `nickname.test.tsx`, `register-real-server.test.tsx`, `e2e/registration-nickname.spec.ts`); the signed-in screens of item 6, the warning of item 3 and the console forms by #1414 (`apps/web/src/components/PlayerName.tsx`, `apps/web/src/lib/player-name.ts`, `apps/web/src/features/players/OddNicknames.tsx`; tests `apps/web/src/components/__tests__/PlayerName.test.tsx`, `e2e/player-nickname.spec.ts`, `Nicknames.test.tsx`)
- **Acceptance:**
  1. **The choice on the form.** The registration form (REG-002) has a checkbox "Zobraziť moje meno verejne", ticked
     by default. Unticking it shows a nickname box ("Prezývka"), which is then required; ticking it again hides the
     box. The rule is the same for every age (the parent or guardian checkbox of REG-002 item 6 is unchanged), and
     "Meno a priezvisko" stays required for everyone (REG-002 item 5). A submission with the box unticked and no
     nickname is refused (`400`, `VALIDATION_ERROR`, field `nickname`).
  2. **Nickname rules.** A nickname is 2 to 30 characters after trimming; otherwise `400`, `VALIDATION_ERROR`, field
     `nickname`. It is refused (`409`, `NICKNAME_TAKEN`, field `nickname`) when it equals another player's nickname or
     another player's real name in the same tournament, compared ignoring case, diacritics and extra spaces ("kubo",
     "Kubo " and "KUBO" are one nickname; "jakub kovac" clashes with the player "Jakub Kováč"). A nickname that holds an
     entry of the prohibited-word list (item 15) is refused (`400`, `VALIDATION_ERROR`, field `nickname`). The
     refusal never names the player it clashes with.
  3. **Not a normal nickname.** The players page (ADM-003) warns about a nickname that a check judges not to be a
     normal nickname, for example random letters such as "xkqzvw". Like the shared-name warning of REG-004 item 3, it
     never blocks anything and changes nothing by itself: each listed player has a button that opens the edit form,
     and the warning goes away by itself once the nickname changes (or is cleared). Withdrawn players do not count.
     The check is a pure function in `packages/rules`, computed on read; no flag is stored.
  4. **Schema.** `players.show_name` (boolean, NOT NULL, default true) and `players.nickname` (text, NULL, at most 30
     characters, with a length check constraint), and a check constraint `show_name OR nickname IS NOT NULL`, with
     their own migration (before the 27 Dec freeze). Existing players keep `show_name = true` and no nickname.
  5. **The public name.** A player's public name is the nickname when `show_name` is false, otherwise the full name.
     Every public page, TV mode and every public read endpoint shows the public name only (PRV-001 item 1); a nicknamed
     player's real name appears in no public response. The player's own personal-link page (REG-003, DSH-006) shows
     the public name only, like every other public page.
  6. **Signed-in screens.** The referee screens (the match list SCO-002, the scoring screen and its sheets), the buffet
     (BUF-004 list, BUF-005 popup, search) and the whole admin console (players list, groups, control room, queues,
     issue flags, bracket, audit) show the real name as today, followed by the nickname in smaller, muted text (for
     example "Jakub Kováč · *Kubo*"), only for a player who has one.
  7. **Search.** Default: the public search (Matches tab, DSH-003 item 2) matches the public name only, so a real name
     never finds a nicknamed player; the console, buffet and referee searches match the real name and the nickname,
     both ignoring diacritics and case (I18N-006).
  8. **Exports and diplomas.** CSV exports and the results PDF (ADM-007) and the diplomas (ADM-008, ADM-016) use the
     real name; a nickname appears in none of them.
  9. **Unchanged elsewhere.** Duplicate detection (REG-004 item 1) and the shared-name warning (REG-004 item 3) compare
     real names only, as today. Live events carry no names (LIV), so they are unchanged. "Delete this player"
     (PRV-004) removes the nickname with the rest of the record (an anonymised player has `show_name = true`, no
     nickname). A merge (REG-004 item 2) keeps the kept record's `show_name` and nickname; the removed record's
     nickname is deleted with it.
  10. Default: a nickname is stored trimmed, with runs of spaces inside it collapsed to one and invisible characters
      removed. The clash check of item 2
      counts every player of the tournament that has a name or nickname, withdrawn players included (their results
      still show their public name), but not an anonymised one; the player's own real name never clashes with their
      own nickname. A later registration whose real name equals an existing nickname is not refused (real names are
      never refused for this).
  11. Default: a public response puts the public name in the player's existing name field, with no separate nickname
      field and no sign of whether the name is a nickname; public lists sort by the public name (I18N-005).
      Signed-in endpoints return the name and the nickname as two fields.
  12. Replaced by item 15 (owner, 22 Dec 2026): the hand-written blocklist in `packages/rules` is removed, and the
      list and the matching are those of item 15.
  13. Default: item 3's check flags a nickname when its letters hold no vowel (`a e i o u y`, with their accented forms,
      and the syllabic `r l ŕ ĺ`), or hold five or more consonants in a row, or when one character repeats four or more
      times in a row, or when it has more digits than letters. "xkqzvw" and "aaaaa" are flagged; "Kubo", "Peťo",
      "Vlk" and "Maťo 7" are not. Default: `r` and `l` count as vowels everywhere in a nickname, so they also end a
      run of consonants.
  14. When `show_name` is true, no nickname is stored: a form sent with the box ticked stores no nickname (any
      nickname sent with it is ignored), and an edit that ticks the box clears the stored nickname. A ticked box
      always means no nickname.
  15. **The prohibited-word list** (owner, 22 Dec 2026: an open-source list, not our own rules). Default (the
      list chosen in #1453): the list is the union of three open-source lists, vendored as data files in `packages/rules` (no download at run time, no new
      runtime or build dependency):
      - Czech and English: the files `cs` and `en` of
        [LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words](https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words)
        at commit `5faf2ba42d7b1c0977169ec3611df25a3c08eb13`, licence CC BY 4.0 (41 and 403 entries; sha256 of the
        files at that commit begin `90706df86709bade` and `af851ecef1d5f212`).
      - Slovak: the `sk` array of `data/build.json` in the npm package
        [`washyourmouthoutwithsoap`](https://www.npmjs.com/package/washyourmouthoutwithsoap) version 1.0.2 (tarball
        integrity `sha512-N008S6j3VoPgjUwvW1Q2roTYg9Xuy1LfR/R4BdjddhzM8YBNgIR4FpSQ9zVmNkvpi/fS9cfAQLSjWKXE3wQ1zA==`),
        licence MIT, © 2018 Andrew Sliwinski (140 entries). It is the only open-source Slovak list found; its
        entries are machine translations of an English list.
      - Each file is copied entry for entry, unchanged, next to its licence text (the CC BY 4.0 notice with the
        source, the commit and a note that entries are folded and some excluded at load; the MIT copyright and
        permission notice). A `README.md` beside them credits all three, and the repository `README.md` links it.
      Matching, applied in the same way to the nickname and to every entry:
      - **Fold:** lower case; diacritics removed; the digits `0→o`, `3→e`, `4→a`, `5→s`, `7→t`, and `1` once as `i`
        and once as `l`, so each text has up to two foldings and any folding of the nickname is compared with any
        folding of each entry. Default: every other character that is not a letter `a`–`z` separates words.
      - **Refused** when the folded entry's words appear in the folded nickname as consecutive whole words, or when
        the folded entry with separators removed equals the folded nickname with separators removed. Default: an
        entry that folds to no letters (for example one made only of symbols or emoji) is skipped, and an entry with
        fewer than 3 letters after folding is used only by the second rule (the whole nickname). A word that
        merely contains an entry passes (as before); for example "Kubo 15" passes.
      - **Exclusions:** Default: one more vendored file in `packages/rules` lists the folded entries that are not
        used, because once folded they equal an ordinary, inoffensive Slovak word or a Slovak first name or surname
        (machine translation and folding produce such entries; Slovak "horný" folds to an English entry). Only that
        reason excludes an entry, and each exclusion is visible in the build PR. These must pass: every sample name in
        `docs/05-slovak.md`, "Horný", "Kohút", "Sýkorka", "Koberec", "Odvaha", "Hore", "Peklo" and "Spať". Never
        log, return or show which entry matched (the refusal stays `400`, `VALIDATION_ERROR`, field `nickname`).
      - Default: the list is used where the blocklist was (`nicknameProblem` on the server and the form, REG-008
        item 2); the players page check of item 3 is unchanged. Nicknames saved before the change stay as stored;
        the list applies to new and edited nicknames.
- **History:** 2026-12-22: new, owner's decision (#1406, epic #1405): the form's checkbox ticked by default and the
  required nickname when unticked (answer 2a), the nickname rules and the players page flag (3b), the schema (4b),
  the signed-in screens (5a), the personal link showing the public name only (6b), the exports and diplomas keeping
  the real name (7b), for the 29 Dec event (1a). Item 7 (search) settled by default, 2026-12-22 (the owner did not
  answer it separately). The clash code `NICKNAME_TAKEN` and items 10 to 13 settled by default, 2026-12-22.
  2026-12-22: owner's answer on #1415 (question 1, option a): item 14 added, replacing the Open line: a ticked box
  stores no nickname and an edit that ticks it clears the nickname. 2026-12-22: item 4 implemented via #1408.
  2026-12-22: settled by default in #1409: invisible characters are removed (item 10), and `r` and `l` always count
  as vowels (item 13). 2026-12-22: the server side of items 1, 2, 9, 10 and 14 implemented via #1410.
  2026-12-22: items 5 and 8, item 7's public search and item 11's public answers implemented via #1411.
  2026-12-22: the server side of items 3 and 6 and item 7's signed-in searches implemented via #1412. Settled by default:
  the console reads its standings, matches and bracket under `/api/admin/t/<id>/play/`, not from the public routes, so
  it keeps the real name. The referee's screens have no search; the list carries both names for one.
  2026-12-22: item 1 and the form's side of items 2, 12 and 14 implemented via #1413. Settled by default: the
  confirmation page shows the public name right after registering, not after a reload (like the status, REG-005
  item 3); while the box is unticked the data-use notice says who still sees the real name and that the nickname is
  the public one (PRV-002 item 1).
  2026-12-22: **Default:** where a player's name is shown on its own (rows, cards, headings, sheets) the nickname
  follows it in smaller, muted italics; a sentence (a question, a notice) and a list of choices, which hold plain text,
  say "Jakub Kováč · Kubo". A screen-reader label of a button may keep the real name alone. The
  warning of item 3 is a closed line with the count, like the shared-name one, and gives the reason for each player
  (item 6 and item 3, settled by default, 2026-12-22).
  2026-12-22: items 3, 6 and 7 delivered on the signed-in screens by #1414; status to implemented.
  2026-12-22: owner's answer on #1453 (owner, 22 Dec 2026, answer 2): item 15 added and item 12 replaced
  (an open-source prohibited-word list for Slovak, Czech and English, with digit swaps). The lists and their
  versions, the exclusions file, the attribution files, the separator rule and the skipping of short entries settled
  by default, 2026-12-22. Status back to
  accepted until #1454 delivers item 15.
  2026-12-22: items 12 and 15 implemented via #1454 (the hand-written blocklist removed); status to implemented.
