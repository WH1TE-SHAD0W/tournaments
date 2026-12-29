# Spec: admin console

- **Module:** admin sign-in and the console; `apps/server/src/modules/admin`, `apps/server/src/lib/auth`, `apps/server/src/lib/audit`, `apps/web/src/features/admin` · **Prefix:** ADM · **Epic:** #15, #16, #31, #32, #1018, #1121, #1396, #1475, #1648, #1649
- **Intent:** `context.md` §2, §4 items 1, 9 · **ADRs:** 0007, 0009 · **Design:** `docs/02-flows.md` (Admin console)

## Purpose
Everything needed to set up, run and close a tournament. Organisers sign up, are approved by a
platform admin and run their own tournaments; the platform admins (the accounts in the `.env`) see
and manage every tournament.

## Requirements

### ADM-001 Organisers and platform admins sign in with email and password
- **Status:** accepted
- **Delivered by:** `apps/server/src/modules/auth/auth.ts`, `apps/server/src/modules/auth/schema.ts`, `apps/server/src/modules/auth/seed.ts`, `apps/server/src/modules/auth/credentials.ts`, `apps/server/src/modules/auth/create-admin.ts`, `apps/server/src/modules/auth/routes.ts` (mounted under `/api/auth` in `apps/server/src/app.ts`, started from `apps/server/src/index.ts`), `apps/server/src/modules/auth/__tests__/auth-flow.test.ts` (#149, #697); roles, sign-up and promoting existing `.env` accounts: #1025 (`apps/server/src/lib/admin-middleware.ts`, `apps/server/src/modules/auth/seed.ts`, `apps/server/src/modules/auth/__tests__/organiser-signup.test.ts`); screens: `apps/web/src/features/admin/` and `apps/web/src/routes/admin*.tsx` (#173 sign-in, #194 password reset and email verification, #195 session guard)
- **Acceptance:**
  1. Admins sign in with Better Auth (email + password), with email verification and password reset
     by email (SMTP through a mailbox on our domain); sessions are stored in Postgres.
  2. Every user record has a role: organiser or platform admin. Every console route refuses a request
     without a valid session (`401`); what each role may do is ADM-009 to ADM-011.
  3. Anyone can sign up as an organiser (ADM-009): email and password, then email verification, then
     a platform admin's approval before the account can create a tournament. The accounts defined in
     the `.env` on each VM (email and initial password) are platform admins; the server creates any
     of them that does not exist yet when it starts, and gives an existing one the platform admin
     role. The values are never logged and never committed (FAC-016).
  4. Default: passwords are 12 to 128 characters. A wrong password is limited per browser, not per address: a browser that signed in before (a signed device cookie) is refused for the rest of 5 minutes after 10 wrong tries, and only that browser; a browser without the cookie is never locked: after 10 failures from its address such tries wait in a line, one at a time (1.5 to 2 seconds each), and a full line or 10 seconds of waiting gives "server busy" (`503`, `SERVER_BUSY`, `Retry-After`) and never a lock; the next try may work. Reset and verification mails: 3 per account and hour, the same answer every time. Sessions last 7 days.
- **History:** 2026-12-14: imported from Product Spec v0.3 §2, §17.5. Item 3 settled by default
  (two accounts do not need a sign-up page). 2026-12-14: owner's answer to `context.md` §8 item 10
  (#51): the admin accounts are defined in the `.env`; item 3 changed. Paid sign-in for other users
  is a later phase (Stripe subscriptions, phase 7), not part of this requirement. 2026-12-17: the numbers in the Default line settled by default (#697);
  nobody is locked out through the shared venue address (owner's decision on #708).
  2026-12-18: owner's decision (multi-tournament platform): the app becomes a platform for other
  organisers. Item 3 changed: public organiser sign-up with email verification and a platform
  admin's approval replaces "no public sign-up"; the `.env` accounts become platform admins. Item 2
  changed: the roles are organiser and platform admin. Back to `accepted` so the change is built and
  tested again.

### ADM-002 Tournament setup and lifecycle
- **Status:** accepted
- **Delivered by:** #242 (item 1 in part: the name, venue and date form, `apps/server/src/modules/tournament/routes.ts` behind `/api/admin/tournament`, `apps/web/src/features/setup/`, `apps/web/src/routes/admin.setup.tsx`, `apps/server/src/modules/tournament/__tests__/tournament-setup-route.test.ts`); divisions, match formats, tables, tiebreakers and registration settings wait for their issues; item 2 (start and complete, each with its confirmation) by #243 (`apps/web/src/features/setup/LifecyclePanel.tsx`, `lifecycle-api.ts`, `lifecycle-model.ts`, `SetupConfirmDialog.tsx`; server unchanged: `apps/server/src/modules/tournament/routes.ts` `/start` and `/complete`); item 1 for the registration settings (cap, waitlist, approval mode, contact fields): #245 (`RegistrationSettingsPanel.tsx`); item 1 for the TV timeout icon (`tvTimeoutIcon`) by #1076 (`TvSettingsPanel.tsx`, `resolveTvTimeoutIcon`); item 2's start warning at the minimum of 2 tables by #1219 (`lifecycle-model.ts`, `LifecyclePanel.tsx`, `MIN_TABLES` from `tables-model.ts`); item 5 (the match format panel's spacing and centred save) by #1279 (`MatchFormatPanel.tsx`, `setup.css`); item 6 (the hovered setup panel turns green) by #1281 (`apps/web/src/features/setup/setup.css`, `--setup-panel-hover` in `apps/web/src/styles/theme.css`; test `e2e/admin-setup-panel-hover.spec.ts`); item 7 (the sponsors panel, SPN-006) by #1392; item 8 (the support panel, SPN-011) by #1491
- **Acceptance:**
  1. The admin sets the tournament's name, date, venue, divisions (DIV-001), match formats (DIV-010),
     tables (TAB-001), tiebreaker order and standings points (RUL-007, RUL-008), and registration
     settings (REG-001, REG-005, optional phone or email fields), and whether the TV card shows the
     used-timeout icon (SCO-009 item 6; on by default, the `tvTimeoutIcon` settings key).
     Default: a save on the setup screen shows its result inside the panel that saved, by its save button
     (for a division's own match format, in that division's row). The page does not scroll and the focus
     stays on the button; a division's editor closes after its save, so there the focus goes to the
     division's edit button, brought into view if needed. A confirmation is announced to screen readers and goes away after 6 seconds; an
     error, a version conflict included, is announced and stays until the panel's next action (settled by
     default, 2026-12-22, #1407).
     When a division starts while its format editor is open, the editor closes and the division's "locked"
     text shows once: as the announced result of a refused save, or as the row's hint (settled by default,
     2026-12-22, #1448).
  2. The tournament moves Draft → Running → Completed, each by an explicit admin action with a
     confirmation screen.
     Default: the start confirmation warns, without blocking, when the event has fewer tables than
     TAB-001 item 1's minimum of 2 (settled by default, 2026-12-19, #1214).
  3. Many tournaments exist at once. Each is owned by exactly one organiser account (no
     co-organisers; helpers share that login) and has a generated ID, never a readable slug, which
     its public URLs use (`/t/<id>/…`, DSH-001).
  4. The generated ID is 10 random characters from lowercase letters and digits (`a`–`z`, `0`–`9`).
  5. The match format panel on the setup screen (**FORMÁT ZÁPASU · POČET SETOV**, DIV-010 item 1): its
     text lines under the heading stand 10 px further from the heading than the console's usual gap
     under a panel heading, as on the Tables panel, and its save button (**Uložiť formát zápasov**) is
     centred horizontally in the panel, on the 1920×1080 and 390×844 viewports.
  6. On the setup screen (Nastavenie), the panel under the pointer gets the page-title card's
     background treatment, but its gradient fades from a dark green to the background colour; when
     the pointer moves to another panel, the first returns to its normal background. The title card
     keeps its own gradient; borders, layout, spacing and content do not change.
     Default: every panel below the title card; the same gradient shape and direction as the title
     card, its green start colour a theme CSS variable with a dark and a light value; a panel with
     keyboard focus inside it (focus-visible) gets the same background, but at most one panel is
     green at a time and the hovered panel wins over a focused one; no effect on touch screens
     (`hover: hover` only); a fade of about 150 ms, none under reduced motion (settled by default,
     2026-12-19, #1281).
  7. The sponsors panel on the setup screen: SPN-006.
  8. The support panel on the setup screen: SPN-011.
- **History:** 2026-12-14: imported from Product Spec v0.3 §5, §10. 2026-12-18: owner's decision
  (multi-tournament platform): item 3 changed from "one tournament exists at a time" to many
  tournaments, each owned by one organiser, with a generated ID.
  2026-12-18: owner's answer on #1001: item 4 added: the ID is 10 random lowercase letters and digits.
  2026-12-18: owner decisions on #1076: item 1 adds the TV timeout-icon setting, on by default
  (settled by default, 2026-12-18). 2026-12-18: the TV timeout icon of item 1 delivered by #1076.
  2026-12-19: owner request 19 Dec 2026 (#1214): the start warning of item 2 counts against the minimum of 2 tables (TAB-001 item 1), not 4 (settled by default, 2026-12-19).
  2026-12-19: item 2's start warning at 2 tables delivered by #1219.
  2026-12-19: item 5 added on the owner's request on #1279 (annotated screenshot, 2026-12-19): 10 px more space under the match format panel's heading and a centred save button; waits for #1279.
  2026-12-19: changed, owner's request, 2026-12-19, #1281 (screenshot): item 6 added (the hovered setup panel turns dark green like the title card). Its Default (which panels, gradient variable, keyboard focus, touch, fade) settled by default, 2026-12-19.
  2026-12-19: item 6 delivered by #1281.
  2026-12-19: item 5 delivered by #1279.
  2026-12-22: item 1's Default (a save's result shows inside its panel, no scroll, focus stays) settled by default, 2026-12-22, #1407; delivered by #1407.
  2026-12-22: item 1's Default extended (the locked text shows once when a division starts with its format editor open) settled by default, 2026-12-22, #1448.
  2026-12-22: owner's decision (#1387, epic #1386): item 7 refers to the sponsors panel (SPN-006).
  2026-12-22: item 7 delivered by #1392.
  2026-12-24: owner's decision (#1490, epic #1489): item 8 refers to the support panel (SPN-011).

### ADM-003 Players list
- **Status:** accepted
- **Delivered by:** #246 (items 1 and 2); item 1's phase field on the server by #1317 (`getAdminPlayers`), its "Fáza" column by #1333 (`apps/web/src/features/players/PlayersTable.tsx`, `players-api.ts`; `apps/web/src/features/players/__tests__/PlayersScreen.test.tsx`); item 3 waits for its issues; item 4 by #1323 (`ClubToggle.tsx` in the row actions); item 5 by #1326 (ADM-019 item 1); item 1's attendance button and item 6's attendance filter by #1477 (`ArrivedToggle.tsx`, `PlayersScreen.tsx`; tests `ArrivedToggle.test.tsx`, `arrived.test.ts`), item 6's status filter and item 7 by #1480 (`players-sort.ts`, `PlayersTable.tsx`, `PlayersScreen.tsx`; tests `players-sort.test.ts`, `PlayersSort.test.tsx`, `arrived.test.ts`); item 8 by #1527 (`placement-filter.ts`, `PlayersScreen.tsx`; tests `placement-filter.test.ts`, `Placement.test.tsx`, `e2e/admin-manual-placement.spec.ts`); item 3's "Nový odkaz" by #1632 (REG-007 item 9) and "Odkaz a QR" by #1643 (REG-007 item 13); item 9's red flag, its number, the column and its filter by #1663 (`SstzCells.tsx`; test `SstzColumn.test.tsx`); its orange flag and number by #1664; item 10 by #1714 (`PlayersTable.tsx`, `players-sort.ts`, `apps/web/src/lib/format.ts`; tests `RegisteredColumn.test.tsx`, `admin-list-registered.test.ts`, `e2e/admin-players.spec.ts`)
- **Acceptance:**
  1. The admin sees all players with name, age, sex, status, source, division and phase ("Fáza",
     DIV-012, next to the division), sorted by name with Slovak collation (I18N-005) until another order is
     picked (item 7), and the attendance button of ADM-021 beside the name.
  2. Search by name ignores diacritics (I18N-006).
  3. From the list the admin can edit, withdraw, merge duplicates (REG-004), move between divisions
     (DIV-003), import (REG-007), export (ADM-007), delete a player's data (PRV-004) and show a player's
     personal link ("Odkaz a QR", REG-007 item 13) and make a new one ("Nový odkaz", REG-007 item 9).
  4. From the list the admin marks or unmarks a club player (ADM-018).
  5. The list has a "Klub" filter, a count of the marked players and a badge next to a marked
     player's name, admin only (ADM-019 item 1).
  6. Besides the category and "Klub" filters the list has an attendance filter (all, present, not present; ADM-021)
     and a status filter (all, or one of the four statuses). All filters and the search work together. "Not present"
     lists active players only.
  7. A tap on a column header sorts the list by that column, ascending first and descending on the next tap: name, age,
     sex, status, source, division, phase and attendance (by arrival time). The sorted column shows its direction, also
     to a screen reader. Default: equal values follow by name; empty values come last in both directions; words sort by
     their Slovak label (I18N-005); the headers are buttons at least 44 px tall. The order stays when the search or a
     filter changes and the ticked rows stay ticked; leaving the screen returns to the order by name.
  8. The list has a filter for players who are in no category or group ("Zaradenie"): all, **"Bez kategórie"** and
     **"Bez skupiny"**, each of the two with its number of players over the whole tournament. "Bez kategórie" lists the
     active, present players (ADM-021) counted in no division: the same players as "Nepriradení" (DIV-012 item 2). "Bez
     skupiny" lists the active players of a division in stage `started` or `group_stage` who have no place in its groups.
     It works together with the search and the other filters (item 6); from it the players are placed by hand (DIV-014). Default: "Bez skupiny" also lists a
     player whose attendance mark was taken back, because they too keep the group matches from starting.
  9. The flags, their numbers, the column "Overenie SSTZ" and its filter: DET-007.
  10. The list has a column **"Registrovaný"** with the date and time each player was registered or added (the
      player's creation time, `players.created_at`), in Slovak format (I18N-003, e.g. "28. 12. 14:05"), the year only
      when it is not this year's. A tap on its header sorts by it (item 7). It is admin-only, like the rest of the list.
- **History:** 2026-12-14: imported from Product Spec v0.3 §10 and `docs/02-flows.md`. 2026-12-20:
  owner's decision on #1317, 2026-12-20: item 1 adds the "Fáza" column next to the division.
  2026-12-20: owner's decision on #1323, 2026-12-20 (club players, edge case 42): item 4 added (ADM-018).
  2026-12-20: owner's review of the club-player user stories, 2026-12-20 (#1326): item 5 added (ADM-019 item 1).
  2026-12-20: item 5 delivered by #1326.
  2026-12-20: item 1's "Fáza" column implemented via #1317 and #1333; status stays accepted (item 3).
  2026-12-24: owner's decision (#1476, epic #1475): item 1 names the attendance button, items 6
  (attendance and status filters) and 7 (sorting) added; the search (item 2) stays as it is. The details of item 7
  settled by default, 2026-12-24.
  2026-12-24: item 1's attendance button and item 6's attendance filter delivered by #1477; status stays accepted
  (item 6's status filter and item 7, #1480).
  2026-12-24: owner's answer (#1527): item 8 added ("in the players list there shall be a way to filter in people on site
  that are not in category"). "Bez skupiny", the numbers and item 8's Default settled by default, 2026-12-24.
  2026-12-24: item 6's status filter and item 7 delivered by #1480; status stays accepted (item 3).
  2026-12-24: item 8 delivered by #1527; status stays accepted (item 3).
  2026-12-25: owner's decision, 2026-12-25 (#1632): item 3 names "Nový odkaz".
  2026-12-25: "Nový odkaz" delivered by #1632; status stays accepted (item 3).
  2026-12-25: owner's decision, 2026-12-25 (#1643): item 3 names "Odkaz a QR".
  2026-12-25: "Odkaz a QR" delivered by #1643; status stays accepted (item 3).
  2026-12-28: owner's request (#1654): item 9 refers to the SSTZ flag (DET-007), after the event.
  2026-12-28: item 9 but the orange flag delivered by #1663; status stays accepted (items 3 and 9).
  2026-12-28: item 9 delivered by #1664; status stays accepted (item 3). 2026-12-29: owner's request (#1714): item 10, the "Registrovaný" column; its format and sorting settled by default. 2026-12-29: item 10 delivered by #1714; status stays accepted (item 3).

### ADM-004 Referee PIN
- **Status:** implemented
- **Delivered by:** #268 (items 1 to 3: the PIN field, the warning and confirmation, and the audit entry without the PIN on the setup screen; the server's change, version and audit in `apps/server/src/modules/tournament/`); per tournament by #1029 (`/api/admin/t/<id>/tournament`: the PIN and version of the chosen tournament, its audit entry carries that tournament); items 4 to 10 by #1067 (the copy in `lib/secret-copy.ts`, `GET /api/admin/t/<id>/tournament/pin` in `modules/tournament/`, "Zobraziť aktuálny PIN" on the setup screen); item 11 by #1264 (`apps/web/src/features/setup/PinChangeWarning.tsx`, `RefereePinPanel.tsx`, `SetupScreen.tsx`, `setup.css`; tests `apps/web/src/features/setup/__tests__/PinPanels.test.tsx`, `e2e/admin-pin-panels.spec.ts`); item 11 f by #1276 (the `admin-setup-pin-actions` group in `RefereePinPanel.tsx`, `setup.css`; test `e2e/admin-pin-panels.spec.ts`); item 11 f as one centred column by #1285 (`setup.css`, a comment in `RefereePinPanel.tsx`; test `e2e/admin-pin-panels.spec.ts`); item 5 while a save runs by #1222 (`RefereePinPanel.tsx`; tests `apps/web/src/features/setup/__tests__/RevealWhileSaving.test.tsx`, `e2e/admin-pin-panels.spec.ts`)
- **Acceptance:**
  1. The admin sets and changes the shared referee PIN (4 to 8 digits); only its hash is stored.
  2. Changing it increases the PIN version and signs every referee out (SCO-001).
  3. Each change writes an audit entry without the PIN.
  4. Item 1 changed: besides the hash (used to check a PIN) an encrypted copy of the PIN is stored, made
     with authenticated encryption (AES-256-GCM, a fresh random nonce per copy) under a key read from the
     server's `.env` (PLT-013). Setting or changing the PIN writes the hash and the copy together and
     bumps the version in one transaction; a refused change (not 4 to 8 digits, `400`) leaves hash, copy
     and version as they were.
  5. The setup screen of a tournament has a "Show PIN" action. Only after it is pressed does the screen ask
     `GET /api/admin/t/<id>/tournament/pin`, which answers `200` with the current PIN of that tournament
     (never another tournament's) and the header `Cache-Control: no-store`. The PIN is not part of the
     setup screen's ordinary response and is not shown on load.
  6. Default: the PIN may be shown by a platform admin and by the organiser who owns that tournament (the
     same people who may change it). A signed-in organiser of another tournament gets `403`; a request
     with no console session gets `401`; a referee cookie or a public request gets `401` or `403` and
     never the PIN.
  7. Each press of "Show PIN" writes an audit entry (who, which tournament, when) that does not contain
     the PIN.
  8. The PIN appears in no other response, no log line, no error report and no audit entry (PRV-005).
  9. If the tournament has a PIN set but no readable copy (it was set before the copy existed, or the
     key in `.env` changed so the copy cannot be decrypted), the endpoint answers `409` with the code
     `PIN_COPY_UNAVAILABLE`, the screen shows a clear message (not an empty field) and the fix is to set a
     new PIN, which replaces hash and copy. Referees' own sign-in with the old PIN keeps working until
     then. A tournament with no PIN set answers `404` `PIN_NOT_SET`.
  10. Changing the PIN replaces the encrypted copy and the hash and bumps the version; the previous
      copy is not kept, and SCO-001 is unchanged.
  11. The panel on the setup screen (Nastavenie), the same for the buffet PIN (BUF-001 item 7):
      a. On a wide screen (the 1920×1080 viewport) the referee PIN panel and the buffet PIN panel sit side
         by side, the referee PIN on the left; on the 390×844 phone they stack, the referee PIN first.
      b. On these two panels only, the status line under the heading ("PIN je nastavený. Nový PIN ho
         nahradí." or "PIN zatiaľ nie je nastavený…") stands 10 px further from the heading than the
         console's usual gap under a panel heading, in both states.
      c. "Zobraziť aktuálny PIN" (item 5) shows only while a PIN is set; with no PIN set it is hidden.
      d. With no PIN set the save button reads **Uložiť PIN**; with a PIN set it reads **Zmeniť PIN**. The
         field and the **Zobraziť PIN** and **Vygenerovať PIN** buttons stay as they are, and so does the
         confirmation question ("Naozaj zmeniť PIN?…") that a change asks before it is sent.
      e. The panel shows no warning box. The warning ("Zmena PIN-u odhlási všetkých rozhodcov naraz…")
         shows instead as a popup while the pointer hovers over **Zmeniť PIN**; with no PIN set (the
         button reads **Uložiť PIN**) there is no popup.
      f. The action buttons (**Zobraziť PIN**, **Vygenerovať PIN**, **Zmeniť PIN** / **Uložiť PIN**, and their
         buffet equivalents) form one vertical column, one button per line, in this order: **Zobraziť PIN** /
         **Skryť PIN**, then **Vygenerovať PIN**, then **Zmeniť PIN** / **Uložiť PIN**. The column is centred
         horizontally in its panel, and so is every button in it, on both viewports of item 11 a, in both
         panels and both states (PIN set or not). Nothing else moves: the heading, the status line,
         "Zobraziť aktuálny PIN", the field and the hints keep their alignment, and the popup of item 11 e
         and the confirmation question of item 11 d are unchanged.
- **Default:** (item 11) the popup also shows while **Zmeniť PIN** has the keyboard focus (focus from a tap
  does not count), and the button names it as its description, so a screen reader reads it. On a touch
  screen (a tap, told apart by the pointer type, not by focus) the first tap on **Zmeniť PIN** shows the popup
  and sends nothing; a second tap while it shows acts as a mouse click does, so the confirmation question of
  item 11 d follows (the issue's "second tap saves" keeps that question; it is not skipped). The popup is the
  console's existing help card (`admin-help-bubble`, as in the off-reason bubble of #1211 and SectionHelp,
  ADM-014) on a wrapper around the button, not the native `title`. It closes when the mouse leaves, the
  keyboard focus moves away, on a tap outside, or on Escape (WCAG 1.4.13). A form sent with Enter from the
  field shows no popup; the confirmation question still asks first. The side-by-side breakpoint is the
  builder's choice, as long as item 11 a holds at both viewports. (item 11 f) Each button keeps its own
  natural width (they are not stretched to one shared width), and the gap between buttons stays the
  group's 8 px. (item 5) While a save that changes the tournament version (details, a PIN, settings, registration window,
  status) is running, "Zobraziť aktuálny PIN" is disabled. A read overtaken by such a save, by a refetch of the record
  or by a newer version is dropped and read again afterwards; each read is audited (item 7). The same for the buffet PIN.
- **History:** 2026-12-14: imported from Product Spec v0.3 §9, §10. Length settled by default.
  2026-12-18: owner decision on #1067 (option A): the admin can see the current PIN. Items 4 to 10 added,
  item 1 changed (hash plus an encrypted copy). Who may see it (item 6) and the PIN being per tournament
  settled by default, 2026-12-18; the error codes in item 9 settled by default, 2026-12-18. Back to
  `accepted` so the change is built and tested. The new column must migrate before the 27 December freeze.
  2026-12-18: owner's answer (#1067): another organiser gets `403`, not `404` (tournaments are publicly
  findable, so their existence is not hidden); item 6 keeps `403`, ADM-011 item 4 and ADR 0016 amended.
  2026-12-19: changed, owner's request #1264, 2026-12-19 (annotated screenshot): item 11 added (panels side by
  side, more space under the heading, "Zobraziť aktuálny PIN" only when set, **Zmeniť PIN** when set, the warning
  as a popup on hover instead of a box). Its Default (focus, touch, a tooltip card on a wrapper) settled by default,
  2026-12-19. Back to `accepted` until the build delivers item 11.
  2026-12-19: item 11 delivered by #1264.
  2026-12-19: changed, owner's request, 2026-12-19, #1276 (annotated screenshot): item 11 f added (the
  action buttons centred, every wrapped line, in both PIN panels). Back to `accepted` until the build
  delivers item 11 f.
  2026-12-19: item 11 f delivered by #1276.
  2026-12-20: changed, owner's request, 2026-12-20, #1285 (screenshot): item 11 f now stacks the action
  buttons in one centred column, one per line (was one group that wraps as needed). Its Default (natural
  widths, 8 px gap) settled by default, 2026-12-20. Back to `accepted` until the build delivers it.
  2026-12-20: item 11 f (one centred column) delivered by #1285.
  2026-12-24: item 5 while a save is running (#1222): the button waits and an overtaken read is repeated; settled by
  default, 2026-12-24.

### ADM-005 Audit log
- **Status:** accepted
- **Delivered by:** #192 (item 2: the list endpoint `GET /api/admin/audit`); #248 (item 2: the screen at `/admin/audit`, filtered by match, player and kind, without the prototype's text search); #237 and #315 (item 3: no secret or hash in the audit log); #1389 (item 4: the sponsor entries, `apps/server/src/modules/sponsors/service.ts`); item 1 remains
- **Acceptance:**
  1. Every admin action, takeover, undo, score change and queue change writes an entry: who (admin
     email, or "referee" with the name typed on the match and the device id), what, before, after,
     when.
  2. The admin can view the log, newest first, filtered by match, player or kind.
  3. The log never holds tokens or the PIN (registration has no key, REG-001).
  4. The entries for sponsor changes: SPN-002 item 9.
- **History:** 2026-12-14: imported from `docs/03-data-and-api.md` and `CLAUDE.md`.
  2026-12-19: wording follows REG-001 (#1226, #1243): registration has no key any more; no change in behaviour.
  2026-12-22: owner's decision (#1387, epic #1386): item 4 refers to the sponsor entries (SPN-002).

### ADM-006 The admin can edit any match
- **Status:** accepted
- **Delivered by:** #197 (items 1 and 3 on the server: `POST /api/admin/t/:tournamentId/matches/:id/edit` in `apps/server/src/modules/scoring/admin-edit.ts`); #415 (item 2 on the server: `POST /api/admin/t/:tournamentId/matches/:id/edit/preview` and the edit's `confirm`, `apps/server/src/modules/playoffs/knock-on.ts`, `apps/server/src/modules/scoring/knock-on-guard.ts`); the reset of later matches by #429 (BRK-005 item 3, `apps/server/src/modules/playoffs/reset.ts`); #427 (the console's editor: `MatchEditorDialog.tsx` in `apps/web/src/features/match-editor/`, opened from a group's schedule and the confirmed bracket's match list, with the knock-on preview and its confirm; it reads the match with `GET /api/admin/t/:tournamentId/matches/:id`)
- **Acceptance:**
  1. The admin can edit any match's set scores, status and winner at any time, within RUL-001.
  2. A change that alters who advances shows its knock-on effect first (SCO-012 item 3).
  3. Every edit is audited with the old and new values.
  4. Default: an edit sets one of the result statuses (completed, walkover, retired); a match that had not
     ended (scheduled, called, in play) is ended by the edit, leaves its table and its queue moves on.
  5. Default: an edit that changes who advances, a seed order once a later match exists, or a bracket
     match's winner is applied only with `confirm` (409 `KNOCK_ON_CONFIRM_REQUIRED` without it). A new
     bracket winner resets the later matches on confirm (BRK-005 item 3). A group or decider change that
     moves the qualifiers, their seeds or the group's order once a decider or bracket match exists would
     need the bracket drawn again and is refused even when confirmed (409 `CORRECTION_WINNER_BLOCKED`).
     Default: when the division has another decider but no bracket yet, a changed decider result needs `confirm`
     if it moves the qualifiers, their seeds or who is still tied. It is refused only if it would also leave a decider
     of which a match has started without its tie. A draw, and matches that have not started, just stop counting
     (BRK-003 item 2) (settled by default, 2026-12-24).
- **History:** 2026-12-14: imported from Product Spec v0.3 §7, §10. Items 4 and 5 settled by default,
  2026-12-18 (#197); item 5 lapses when item 2 lands (#415). Item 5 changed by default with item 2's
  server part, 2026-12-18 (#415): confirm instead of a refusal, a refusal only where a reset is needed.
  Item 5 changed by default with BRK-005 item 3's reset, 2026-12-18 (#429): a new bracket winner resets
  the later matches on confirm; only a change that would need the bracket drawn again is refused.
  2026-12-24: Default under item 5 (#1597): what a changed decider result does to another decider that rests on it.
  (settled by default, 2026-12-24)
  2026-12-24: fix (#1609): the editor's text of a refused change no longer blames the bracket; it holds for every reason of the refusal (item 5).
  2026-12-24: fix (#1610): the audit entry of a confirmed change also says when it changed who is still tied (item 3).

### ADM-007 Exports
- **Status:** accepted
- **Delivered by:** #193 (item 1 in part: the all-matches CSV `GET /api/admin/export/matches.csv`; item 3 for that export); #435 (item 1: the final-placings CSV per division `GET /api/admin/export/divisions/:divisionId/placings.csv`; item 3 for it); #436 (item 2: the results PDF per division `GET /api/admin/export/divisions/:divisionId/results.pdf`; item 3 for it), in `apps/server/src/modules/exports/`; #442 (the console's Export screen that downloads them, `apps/web/src/features/exports/`); item 4 by #1326 (ADM-019 item 7); item 6 by #1672 (`apps/server/src/modules/exports/service.ts`, `apps/server/src/modules/admin/service.ts`; test `apps/server/src/modules/public/__tests__/pool-names.test.ts`)
- **Acceptance:**
  1. CSV of the final placings per division, and CSV of all matches with players, set scores, status
     and winner; headers and values in Slovak, UTF-8 with diacritics intact.
  2. A PDF of the results per division, in Slovak.
  3. Exports hold names and results only; never age, sex, phone or email.
  4. A club player (ADM-018) is listed with their match results but no rank or placing, and no
     export shows the mark (ADM-019 item 7).
  5. Exports use the player's real name, never the nickname (REG-008 item 8).
  6. A category of the SSTZ pool is named as DIV-015 item 8 says.
- **History:** 2026-12-14: imported from `docs/03-data-and-api.md`. Item 3 settled by default
  (PRV-001).
  2026-12-20: owner's review of the club-player user stories, 2026-12-20 (#1326): item 4 added (ADM-019 item 7). Status back to accepted until #1326's build.
  2026-12-20: item 4 delivered by #1326; status back to implemented.
  2026-12-22: owner's decision (#1406, epic #1405): item 5 added: exports keep the real name (answer 7b). Status back to
  accepted until the nickname build.
  2026-12-28: owner's decision (#1648, spec #1666): item 6 refers to the SSTZ categories' name.
  2026-12-28: the SSTZ categories' name delivered by #1672.

### ADM-008 Printable diplomas
- **Status:** accepted
- **Delivered by:** #437 (items 1 and 2 on the server: the diplomas PDF of a division's top three, A4 portrait, `GET /api/admin/export/divisions/:divisionId/diplomas.pdf` in `apps/server/src/modules/exports/`); #444 (item 1: printing from the console, which opens that PDF in a new tab, `apps/web/src/features/exports/`); item 5 by #1672 (`apps/server/src/modules/exports/service.ts`, `apps/server/src/modules/admin/service.ts`; test `apps/server/src/modules/public/__tests__/pool-names.test.ts`)
- **Acceptance:**
  1. The admin prints diplomas for a division's placed players, in Slovak, with the tournament name,
     date, division, placing and player name.
  2. Default: the top three per division get one; A4 portrait.
  3. A club player (ADM-018) has no placing and gets no diploma.
  4. A diploma carries the player's real name, never the nickname (REG-008 item 8).
  5. A category of the SSTZ pool is named as DIV-015 item 8 says.
- **History:** 2026-12-14: imported from Product Spec v0.3 §10 and `docs/02-flows.md`. Item 2 is the
  spec's stated assumption. 2026-12-14: owner's answer to `context.md` §8 item 4 (#42, option a):
  items 1 and 2 confirmed; the layout comes from a v0 design.
  2026-12-20: owner's decision on #1323, 2026-12-20 (club players, edge case 42): item 3 added (ADM-018). Status back to accepted until #1323's build.
  2026-12-22: owner's decision (#1406, epic #1405): item 4 added: diplomas keep the real name (answer 7b).
  2026-12-28: owner's decision (#1648, spec #1666): item 5 refers to the SSTZ categories' name.
  2026-12-28: the SSTZ categories' name delivered by #1672.

### ADM-009 Organisers sign up and wait for a platform admin's approval
- **Status:** implemented
- **Delivered by:** #1024 (schema only: `user.approval_status`, `pending` by default); server (items 1 to 7 without the page): #1025 (`apps/server/src/modules/auth/routes.ts` `POST /api/auth/sign-up/email`, `apps/server/src/modules/auth/auth.ts`, `apps/server/src/lib/tournament-access.ts` `requireApprovedAccount`, `apps/server/src/modules/auth/__tests__/organiser-signup.test.ts`); the sign-up page, verification landing page, pending and not-approved screens (items 1 to 3, 5 and 7): #1032 (`apps/web/src/features/admin/SignUp.tsx`, `AdminGuard.tsx`, `auth-api.ts`, `apps/web/src/routes/admin_.sign-up.tsx`, `admin_.email-verified.tsx`, `e2e/admin-organiser-sign-up.spec.ts`)
- **Acceptance:**
  1. A sign-up page, reached from `/admin/sign-in`, lets anyone create an organiser account with
     email, password (ADM-001 item 4 limits) and name. The account must verify its email through the
     link sent before it can sign in.
  2. A new account is pending until a platform admin approves it (ADM-010). A pending account can
     sign in, but the console tells it that it waits for approval, and creating a tournament is
     refused (`403`, `ACCOUNT_PENDING`).
  3. Sign-ups are rate-limited per IP address (PLT-004 item 4); over the limit the page says to try
     again later (`429`).
  4. Every sign-up, approval and rejection writes an audit entry, never the password or a token.
  5. Default: signing up with an email that already has an account gives the same answer and the
     same page as a new sign-up, so the page never reveals whether an email is registered.
  6. Default: no email is sent to the platform admins about a new sign-up; the pending accounts wait
     in the console's list (ADM-010 item 2).
  7. A rejected account that signs in sees "account not approved" and cannot create a tournament
     (`403`). The same email cannot sign up again.
- **History:** 2026-12-18: added by owner's decision (multi-tournament platform). Items 5 and 6
  settled by default, 2026-12-18. 2026-12-18: owner's answer on #1001: item 7 added: a rejected account
  sees "account not approved", cannot create tournaments, and its email cannot sign up again.

### ADM-010 Platform admins manage every tournament and approve organisers
- **Status:** implemented
- **Delivered by:** #1024 (schema only: `user.role` `organiser` or `platform_admin`; the `.env` accounts are platform admins, item 6); items 2 to 4 and 6 (server): #1025 (`apps/server/src/modules/auth/accounts-routes.ts` under `/api/admin/accounts`, `accounts-service.ts`, `seed.ts`, `apps/server/src/lib/tournament-access.ts`); the approvals screen (items 2 to 4): #1032 (`apps/web/src/features/accounts/`, `apps/web/src/routes/admin.accounts.tsx`, a console section shown to platform admins only); item 1 (server: the full list with `ownerEmail`, #1026; the screen: #1033, `apps/web/src/features/tournaments/TournamentsScreen.tsx`, a platform admin opens and manages any tournament under `/admin/t/<id>/…`)
- **Acceptance:**
  1. A platform admin sees every tournament in the console's list (ADM-011), with its owner's email,
     and can open and manage any of them with everything its owner can do.
  2. A platform admin sees the accounts waiting for approval (email, name, sign-up date, oldest
     first) and approves or rejects each one. An approved account can create tournaments from its
     next request.
  3. An organiser cannot see, approve or reject other accounts (`403`).
  4. Each approval and rejection is audited with the platform admin's email.
  5. Default: a platform admin can also create tournaments, owned by that platform admin's account.
  6. Default: the accounts listed in the `.env` (ADM-001 item 3) are approved platform admins, and so
     are the admin accounts that existed before the multi-tournament migration.
  7. Default: the list of item 2 shows only accounts that verified their email; an account that has
     not verified cannot sign in yet, and an unanswered sign-up never fills the list.
- **History:** 2026-12-18: added by owner's decision (multi-tournament platform). Item 5 settled by
  default, 2026-12-18. Item 6 settled by owner, 2026-12-18 (#1024). Item 7 settled by default,
  2026-12-18 (#1025). 2026-12-18: the console screens delivered by #1033; status implemented.

### ADM-011 The console lists, creates and chooses tournaments
- **Status:** implemented
- **Delivered by:** #1024 (item 7: the columns and the migration that fills them); item 4, the shared check: #1025 (`apps/server/src/lib/tournament-access.ts` `requireTournamentAccess`), applied to the routes by #1026 to #1028; items 1, 2 and 6 (server: `GET` and `POST /api/admin/tournaments`, `apps/server/src/modules/tournaments/`, test `apps/server/src/modules/tournaments/__tests__/tournaments.test.ts`) and item 4 for those routes: #1026; items 3 and 4 for players, registration, divisions and groups on the server: #1027 (`apps/server/src/lib/tournament-scope.ts`, `apps/server/src/modules/divisions/scope.ts`); items 3 and 5, server side (tables, flags, playoffs, audit, exports and the admin takeover under `/api/admin/t/:tournamentId/…`, `apps/server/src/modules/tournament/scoped-routes.ts` and `requireInTournament` in `apps/server/src/lib/tournament-scope.ts`; audit entries written with their tournament; test `apps/server/src/modules/tournament/__tests__/per-tournament-play.test.ts`) and item 4 for those routes: #1028; the screens (items 1 to 3, 6 and 8: the list at `/admin`, the create form at `/admin/new`, the chosen tournament's sections under `/admin/t/<id>/…`, its name, state and the way back in the frame, every admin request sent to `/api/admin/t/<id>/…` by `apps/web/src/lib/console-scope.ts`, `apps/web/src/features/tournaments/`, `apps/web/src/features/admin/console/AdminConsole.tsx`) and the setup routes per tournament (details, referee PIN, start and complete under `/api/admin/t/:tournamentId/tournament`, audited with their tournament; test `apps/server/src/modules/tournament/__tests__/console-setup-per-tournament.test.ts`): #1033; item 9: #1383 (`apps/web/src/features/admin/AdminGuard.tsx`; `__tests__/AdminGuard.test.tsx`, `e2e/admin-session-guard.spec.ts`)
- **Acceptance:**
  1. After sign-in the console shows a list of tournaments with name, date, venue and state (Draft,
     Running, Completed, Archived). An organiser sees only the tournaments they own; a platform
     admin sees all of them (ADM-010).
  2. An approved organiser creates a tournament with name, date and venue; it starts in Draft, owned
     by that account, with a new generated ID (ADM-002 item 3). A pending account is refused (`403`,
     ADM-009 item 2).
  3. The admin chooses a tournament from the list; every console screen (setup, players, divisions
     and groups, tables and the control room, referee PIN, audit log, results, exports and diplomas)
     then acts on that tournament only, names it on screen, and offers a way back to the list.
  4. An organiser's request about a tournament they do not own is refused (`403`, `FORBIDDEN`) and
     reveals nothing about it; an unknown tournament id is `404` (`NOT_FOUND`); no console response ever
     contains another owner's data.
  5. The audit log (ADM-005) of a tournament shows only that tournament's entries.
  6. Default: the list is sorted by date, newest first, then by name with Slovak collation
     (I18N-005); archived tournaments stay in the list with their state shown.
  7. `players` and `audit_entries` each get a `tournament_id` column; the migration fills the
     existing rows from the current tournament (ADM-013), so a pool player without a division still
     belongs to one tournament.
  8. Default: the console screens of a chosen tournament live under `/admin/t/<id>/…`; the chosen
     tournament is remembered in the URL only.
  9. Default: a sign-in opens the tournament list of item 1. A page is opened instead only when a signed-out
     visitor asked for it (a link, or a tournament's **Admin**, PLT-014 item 1); a session that ends while a
     page is open does not keep that page.
- **History:** 2026-12-18: added by owner's decision (multi-tournament platform); it overrides the
  earlier answer that only the public site works per tournament. Item 6 settled by default,
  2026-12-18. 2026-12-18: owner's answer on #1001: item 7 added: `players` and `audit_entries` get a
  `tournament_id`, existing rows filled from the current tournament. Item 8 settled by default,
  2026-12-18. 2026-12-18: items 3 and 5 (server side of tables, flags, playoffs, exports, takeover and audit) delivered by #1028. 2026-12-18: the console screens delivered by #1033; status implemented.
  2026-12-18: owner's answer (#1067): item 4's answer for another organiser's tournament is `403`, not
  `404`; an unknown id stays `404` (ADR 0016 amendment).
  2026-12-24: item 9 added, settled by default, 2026-12-24, and delivered by #1383.

### ADM-012 Archiving and deleting a tournament
- **Status:** implemented
- **Delivered by:** #1024 (schema only: the `Archived` tournament state); the actions, server side (items 1, 2, 4 to 7, and item 3's audit entries: `POST /api/admin/tournaments/:id/archive` and `/unarchive`, `DELETE /api/admin/tournaments/:id` in `apps/server/src/modules/tournaments/`, test `apps/server/src/modules/tournaments/__tests__/tournaments.test.ts`): #1026; the confirmation screens (item 3: `/admin/t/<id>/archive`, `/unarchive` and `/delete`, naming the tournament, `apps/web/src/features/tournaments/TournamentActionScreen.tsx`) and the actions offered in the console list by state (items 1, 2 and 6): #1033
- **Acceptance:**
  1. Only a Completed tournament can be archived; archiving one in any other state is refused
     (`409`, `INVALID_STATE`). An archived tournament no longer appears on `/turnaje` (DSH-009), but
     its data stay and its URLs (`/t/<id>/…`, personal links) keep working.
  2. Only a Draft tournament with no players (none in any status: pool, pending, waitlisted,
     withdrawn) can be deleted; deleting any other is refused (`409`, `INVALID_STATE`). Afterwards
     its URLs show the not-found screen (DSH-010).
  3. Both actions need a confirmation screen naming the tournament, and each writes an audit entry
     with who, what and when.
  4. Neither action deletes a player's data; that happens only through PRV-003 and PRV-004.
  5. The tournament's owner and any platform admin may archive and delete it; another organiser is
     refused (`403`, ADM-011 item 4).
  6. A platform admin can unarchive an archived tournament, which returns it to Completed and to
     `/turnaje`; an organiser cannot (`403`). Unarchiving writes an audit entry.
  7. Default: Archived is a tournament state of its own, next to Draft, Running and Completed, so
     the console list shows it as the tournament's state (ADM-011 item 1).
- **History:** 2026-12-18: added by owner's decision (multi-tournament platform). 2026-12-18: owner's answer on #1001: items 5 and 6 added: the owner and any platform admin archive and
  delete; only a platform admin unarchives, audited. Item 7 settled by owner, 2026-12-18 (#1024). 2026-12-18: the console screens delivered by #1033; status implemented.
  2026-12-18: owner's answer (#1067): item 5's refusal is `403`, not `404` (ADM-011 item 4).

### ADM-013 The existing tournament moves to a generated ID
- **Status:** implemented
- **Delivered by:** #1024 (items 1 to 3 and 5: migration `apps/server/migrations/0017_serious_forge.sql`, the owner set in `apps/server/src/modules/auth/seed.ts`, test `apps/server/src/db/__tests__/multi-tournament-migration.test.ts`); item 4, the old root routes show the not-found screen: #1030 (test `apps/web/src/features/tournament-site/__tests__/tournament-site.test.tsx`)
- **Acceptance:**
  1. A migration gives the existing tournament (ID `current`) a new generated ID (ADM-002 item 3) and
     keeps all its data: settings, divisions, players, groups, matches, tables, queues, audit
     entries, the referee PIN hash and version, and the registration window's state (the `registration_key_hash`
     column, which since REG-001 has no key only marks the window open).
  2. After the migration the tournament is owned by the first account listed in the `.env` (a
     platform admin, ADM-001 item 3) and every one of its records is reachable under the new ID; a test over a seeded tournament checks the counts
     before and after.
  3. Several tournaments can then be created; nothing limits the database to one.
  4. Default: the old routes without a tournament (`/tv` and the dashboard tabs at the root) show the
     not-found screen and are not redirected, because no real event has used them yet. `/referee`,
     `/register` and `/player` follow PLT-014 item 2.
  5. Default: the migration cannot read the `.env`, so the owner of item 2 is set when the server
     next starts, by the step that creates the `.env` accounts; until then the tournament has no
     owner. That step gives the first `.env` account every tournament without an owner and never
     changes an owner already set.
- **History:** 2026-12-18: added by owner's decision (multi-tournament platform). Item 4 settled by
  default, 2026-12-18. Must land before the 27 December freeze (no migrations after it).
  2026-12-18: owner's answer on #1001: item 2 changed: the owner is the first account listed in the `.env`.
  Item 5 settled by owner, 2026-12-18 (#1024). 2026-12-18: item 4 delivered by #1030; implemented.
  2026-12-19: item 4's default narrowed by the later owner decision PLT-014 (#1088, #1095): `/referee`,
  `/register` and `/player` now redirect to the one active tournament or open `/turnaje` (#1093).
  2026-12-19: wording follows REG-001 (#1226, #1243): registration has no key any more; no change in behaviour.

### ADM-014 Each console section explains itself in a help message
- **Status:** implemented
- **Delivered by:** #1036 (all items: `SectionHelp` on the console heading in `apps/web/src/features/admin/console/`, texts in `locales/sk/admin.json`)
- **Acceptance:**
  1. Every section of the admin console (setup, divisions, players, groups, bracket, live control
     room, referee reports, audit log, export) shows a help button next to its page heading.
  2. Hovering over the button or focusing it with the keyboard shows a short help text saying what
     the section is for; moving away or `Escape` hides it.
  3. On a phone a tap on the button opens the help text and a second tap, a tap outside or `Escape`
     closes it.
  4. The button is at least 44 × 44 px, has an accessible name, and the help text is linked to it so
     a screen reader announces it.
  5. The help texts are Slovak, in the translation files (I18N-001); a section without a help text
     shows no button.
  6. Default: one help message per section, on the page heading, not on the navigation entries or on
     controls inside a section; the message opens on hover, focus and tap and holds plain text only.
- **History:** 2026-12-18: added by owner's request (#1036). Item 6 settled by default, 2026-12-18.

### ADM-015 The admin uploads the designer's diplomas and Gemini finds the name slot
- **Status:** implemented
- **Delivered by:** items 2 to 5, 8 and 9 on the server by #1125 (`apps/server/src/modules/exports/diploma-templates/`: file checks in `diploma-file.ts`, the analyser interface, validation, 30-second timeout and fake in `analyzer.ts`, the Gemini adapter and its settings in `gemini-analyzer.ts`; error codes `DIPLOMA_FILE_INVALID`, `DIPLOMA_SLOT_NOT_FOUND`, `DIPLOMA_ANALYSIS_UNAVAILABLE`; tests `diploma-templates/__tests__/diploma-file.test.ts`, `analyzer.test.ts`); items 1, 4, 6 and 7 on the server by #1127 (`apps/server/src/modules/exports/diploma-templates/routes.ts` under `/api/admin/t/:tournamentId/diploma-template`, `template-service.ts`: check and analyse into a signed draft, preview, save, delete, audit entries; test `diploma-templates/__tests__/routes.test.ts`); items 1, 4, 6 and 10 in the console by #1128 (the "Šablóna diplomu" card in the export section: `apps/web/src/features/exports/DiplomaTemplateCard.tsx`, `diploma-template-api.ts`, `openForPrinting` in `exports-api.ts`, styles in `exports.css`; texts in `apps/web/src/locales/sk/exports-screen.json`, the export section's help text (ADM-014) in `locales/sk/admin.json`)
- **Acceptance:**
  1. In the export section the admin of a tournament uploads a diploma template: three finished
     diplomas made by any designer in any tool, one each for 1st, 2nd and 3rd place, each with its
     place already printed and only the player's name missing. One template per tournament, used for
     every division; uploading again replaces it, and the admin can delete it.
  2. Each file is PNG, JPEG or a one-page PDF (a longer PDF uses its first page), A4 portrait, at most
     10 MB. The server checks the type by the file's content, not its name or `Content-Type`, refuses
     SVG and any other type (`400`, `DIPLOMA_FILE_INVALID`) and strips the image's metadata.
  3. For each diploma the server sends the artwork as an image to Google Gemini (a vision model) and
     gets back structured data: the empty slot for the name as a box in millimetres on A4 (never the
     signature or venue line), a text colour that matches the artwork and a font size. The server
     validates the answer and keeps the box inside the page margins.
  4. If Gemini finds no slot, gives an answer that fails validation, times out or fails, the upload is
     refused (`422`, `DIPLOMA_SLOT_NOT_FOUND`, or `503`, `DIPLOMA_ANALYSIS_UNAVAILABLE`) and nothing
     is saved; the admin can try again.
  5. Only the artwork is sent to Gemini, never a player's name or other personal data. Gemini is
     called once per uploaded file; its result is stored with the template (ADM-017), so printing
     never calls it. The Gemini API key and model come from the server's `.env` and are never logged
     or returned by an endpoint.
  6. Before saving, the admin sees a preview of each of the three diplomas with a sample name from
     `docs/05-slovak.md` in the detected slot, drawn as ADM-016 prints it.
  7. Only an admin of the tournament (or a platform admin) can upload, view, replace or delete its
     template (`403` otherwise). Uploading, replacing and deleting a template write audit entries
     (ADM-005) without file contents.
  8. Default: Gemini is called through a provider-neutral analyser interface; tests and CI use a fake
     analyser that returns a fixed slot and never call Google. The request times out after 30 seconds.
  9. Default: a file is A4 portrait when its height ÷ width is within 2 % of A4's; an image narrower
     than 595 pixels (about 72 dpi) or over 25 million pixels is refused (`DIPLOMA_FILE_INVALID`). A
     PDF is kept as uploaded, so it stays vector (ADM-016 item 3); item 2's metadata strip applies to
     PNG and JPEG, and a stored PDF is never served inline from the app's origin. The slot is kept
     10 mm inside the page edges; a slot smaller than 30 × 6 mm after that counts as no slot
     (`DIPLOMA_SLOT_NOT_FOUND`). The font size is kept between 6 and 144 pt.
  10. Default: the console offers Save only after the admin has opened the preview, which opens as a PDF in a
      new tab (saved as a file when the browser blocks the tab); a file over 10 MB is refused on its slot before it
      is sent.
- **History:** 2026-12-18: added by owner's decisions on #1105 (three diplomas per tournament, the app
  places only the full name, Google Gemini reads the diploma, files in Cloudflare R2, one bundled
  font, low priority, after the event). Item 4's refusal and item 8 settled by default, 2026-12-18.
  Item 9 settled by default, 2026-12-19 (#1125). Item 10 settled by default, 2026-12-19 (#1128). 2026-12-19: implemented via #1125, #1127 and #1128.

### ADM-016 Diplomas are printed on the uploaded template
- **Status:** implemented
- **Delivered by:** #1126: `renderDiplomaPage` and `placeName` in `apps/server/src/modules/exports/diploma-templates/render.ts` (`pdf-lib`, `@pdf-lib/fontkit`; the bundled font `apps/server/assets/fonts/GreatVibes-Regular.ttf`, OFL-1.1, `GreatVibes-OFL.txt`); `exportDiplomasPdf` in `apps/server/src/modules/exports/service.ts` uses the template when the tournament has one (files from the file store, checked by sha256); tests `diploma-templates/__tests__/render.test.ts`, `print-on-template.test.ts`
- **Acceptance:**
  1. When the tournament has a diploma template, the diplomas PDF (ADM-008) has one A4 portrait page
     per player placed 1 to 3 in the division: that place's diploma as the full-page background and
     the player's full name written in the detected slot. Without a template, ADM-008's built-in
     layout is used.
  2. The name is written in the stored colour, in one bundled script font under the SIL Open Font
     License that has every Slovak letter (I18N-004), centred in the slot. It starts at the stored
     size and shrinks until it fits the slot's width and height; it is never cut off or wrapped.
  3. The font is embedded (subset) in the PDF; PDF backgrounds stay vector, image backgrounds keep
     their resolution.
  4. Printing works without Gemini and without network access to it.
- **History:** 2026-12-18: added by owner's decisions on #1105. 2026-12-19: implemented via #1126.

### ADM-017 Diploma templates are kept in Postgres and their files in Cloudflare R2
- **Status:** implemented
- **Delivered by:** items 2 and 4, and item 3's file deletion (`deletePrefix`), by #1124 (`apps/server/src/lib/blob-store.ts`, settings in `apps/server/src/lib/env.ts`, test `apps/server/src/lib/blob-store.test.ts`); items 1 and 5 by #1123 (table `diploma_template`, migration 0024: `apps/server/src/modules/exports/schema.ts`; places validated in `apps/server/src/modules/exports/diploma-templates/places.ts`; save, read and delete in `diploma-templates/service.ts`; test `diploma-templates/__tests__/service.test.ts`); item 3, deleting the files with the template or the tournament, by #1127 (`deleteDiplomaFiles` in `diploma-templates/template-service.ts`, called by the template's `DELETE` and by `DELETE /api/admin/tournaments/:id`; test `diploma-templates/__tests__/routes.test.ts`)
- **Acceptance:**
  1. Postgres keeps each tournament's template: its three files' storage keys, their checksums and
     content types, and the slot, colour and font size Gemini found for each place.
  2. The files are kept in a private Cloudflare R2 bucket, read and written by the server through a
     storage interface; the browser never gets a bucket URL. The bucket, endpoint and keys come from
     the server's `.env` and are never logged.
  3. Deleting a template or the tournament (ADM-012) deletes its files from R2.
  4. Default: tests and CI use an in-memory or filesystem store and never call R2. Files are stored
     under `tournaments/<tournamentId>/diplomas/<place>-<sha256>`.
  5. One `diploma_template` row per tournament: `tournament_id` (unique, deleted with the
     tournament), `places` (`jsonb`, keyed by place 1 to 3, each with the file's storage key, sha256,
     content type, slot box in mm, colour and font size; validated by the server before it is saved)
     and `updated_at`. The three places are saved, replaced and deleted together in one row.
- **History:** 2026-12-18: added by owner's decisions on #1105 (tables in Postgres, files in R2).
  2026-12-18: item 5, the table shape, is the owner's answer on #1122 (option a, one row per
  tournament; rejected: one row per place). 2026-12-19: implemented via #1123, #1124 and #1127.

### ADM-018 Club players are marked by the admin and never advance
- **Status:** implemented
- **Delivered by:** items 1 to 5 and the Defaults on the mark's change, empty spots and the public mark by #1323 (`PUT /api/admin/players/:id/club-player`, `setClubPlayer` in `apps/server/src/modules/registration/service.ts`, `players.club_player` migration 0027; `RankedGroup.ineligible` and `divisionAge` in `packages/rules`; `ClubToggle.tsx`); the Default on a one-group small division's placings by #1321 (`groupPlacingsOf` in `apps/server/src/modules/playoffs/service.ts`, test `small-division.test.ts` "BRK-006 AC3, ADM-018"); item 1's lock order by #1602 (`setClubPlayer`, test `club-player-locks.test.ts`); item 6 by #1669 and #1671 (ADM-022)
- **Acceptance:**
  1. In the players section (ADM-003) the admin marks or unmarks a player as **"Registrovaný hráč
     klubu"** (a club player) by hand. The mark is admin-only: it is not on the public registration
     form (REG-002) and it is never shown on public pages, the TV or exports, except as the
     "mimo postupu" mark of item 4 (PRV-001).
  2. The rule covers every marked player, of any age; the admin marks whoever applies. It is stored in
     the column `players.club_player` (boolean, NOT NULL, default false), with its own migration.
  3. A marked player under 18 is counted in and started into the adult divisions of their sex, as if
     their age were 18 (the narrowest adult range that fits their sex), never into the 0–18 division
     (DIV-001 items 6 and 7, DIV-004 item 3). A marked adult stays in the division their age and sex fit.
  4. In the group a marked player plays and is ranked normally, and their matches count for everyone's
     standings (RUL-007, RUL-008). In the standings they carry the mark **"mimo postupu"** (DSH-004).
  5. At qualification a marked player is skipped: the next eligible player in the ranking takes the
     spot (RUL-009 item 4, BRK-002, BRK-003). A marked player never enters a bracket and gets no final
     placing or diploma (BRK-006, ADM-008).
  6. The mark becomes the state "Klub" of a toggle with three states, stored in another column: ADM-022.
- **Default:** changing the mark is an admin change written to the audit log with no name, as for other
  player edits (ADM-005, REG-007 item 3). It is allowed while the player's division has not started;
  after the start it is allowed until the qualifiers of the player's group are computed (the bracket is
  confirmed), and refused after that (409 `INVALID_STATE`, field `clubPlayer`) (settled by default,
  2026-12-20, #1323).
- **Default:** item 3's adult divisions are those whose whole age range is 18 or over, of the player's sex or any sex; a
  division that covers any age under 18 (the default `Deti` 0–18 included) never takes a club player under 18. When no
  such division contains age 18 (for example `Deti` 0–18 next to `Muži 19–35`), the club player goes to the one with the
  lowest lower age (the narrowest on a tie); with no adult division of their sex at all they fit no division (settled by
  default, 2026-12-20, #1323).
- **Default:** a small division that plays one group and no bracket takes its final placings from the
  eligible players only; a marked player in it has no placing (settled by default, 2026-12-20, #1323).
- **Default:** if a group has fewer eligible players than qualifying spots, the spots stay empty and are
  not filled from other groups; the bracket is built as BRK-004 builds it for missing qualifiers (byes)
  (settled by default, 2026-12-20, #1323).
- **Default:** public standings show "mimo postupu" next to the marked player's name, so the public
  understands the cut line; the mark itself and the word "klub" are never shown publicly (settled by
  default, 2026-12-20, #1323).
- **History:** 2026-12-20: added on the owner's decision on #1323, 2026-12-20 (club players, edge case
  42): an admin-only mark, marked kids counted and started in the adult divisions, ranked in the group
  with "mimo postupu", skipped at qualification, no placing or diploma; the column `players.club_player`
  is the owner's approved schema change. The four Defaults settled by default, 2026-12-20, #1323.
  2026-12-20: the Default on adult divisions (whole range 18 or over; lowest lower age when none contains 18) settled by default, 2026-12-20, #1323, because the #1317 default `Deti` 0–18 holds 18.
  2026-12-20: items 1 to 5 and the Defaults but one delivered by #1323; the small-division Default waits for #1321's build, so the status stays accepted. 2026-12-20: the small-division Default delivered by #1321; status implemented.
  2026-12-24: marking a club player takes every division lock of the tournament in the common order (#1602); no change to the rule.
  2026-12-28: owner's decision (#1648, spec #1666): item 6 refers to the three states. Status back to accepted until its
  build, after the event.
  2026-12-28: item 6 on the server by #1669 (ADM-022); the toggle waits for #1671.
  2026-12-28: item 6 delivered by #1671; status implemented.

### ADM-019 Club players are shown and explained around the mark
- **Status:** implemented
- **Delivered by:** #1326: item 1 by `clubPlayer` on `GET /api/admin/players` (`getAdminPlayers`, `adminPlayersQuerySchema`) and the players screen's filter, count and badge (`apps/web/src/features/players/PlayersScreen.tsx`, `PlayersTable.tsx`); item 2 by `parseImportContent` (`CLUB_INVALID`) and `executeBulkImport` in `apps/server/src/modules/registration/service.ts`, `ImportDialog.tsx`; item 3 by `clubShareWarnings` in `packages/rules/src/clubPlayer.ts` and the start confirmation (`apps/web/src/features/divisions/StartPreview.tsx`, `use-start-preview.ts`); item 4 by `skipped` on the qualifiers view (`apps/server/src/modules/playoffs/compute.ts`) and the "Preskočení" row in `apps/web/src/features/playoffs/QualifiersPanel.tsx`; item 5 by `ineligible` on `GET /api/player?token=` (`apps/server/src/modules/public/player-page.ts`) and `PlayerPage.tsx`, `PlayerViewTab.tsx`; item 6 by `cutLineAfter` in `packages/rules/src/cutLine.ts` on the Groups tab (`GroupsTab.tsx`; TV mode draws no cut line yet, BRK-002 item 2); item 7 by the exports reading the final placings only, checked by `apps/server/src/modules/exports/__tests__/club-players.test.ts`; item 3 after the draw by #1342: `clubPlayer` on the admin groups read (`apps/server/src/modules/divisions/groups-read.ts`), `boardClubWarnings` in `apps/web/src/features/groups/groups-model.ts` over `clubShareWarnings`, and the warning box in `DivisionBoard.tsx` (tests `GroupsClubWarning.test.tsx`, `e2e/club-players-board.spec.ts`); item 8 by #1671 (ADM-022 items 6 and 7; tests `ClubFilter.test.tsx`, `ImportClub.test.tsx`, `club-players-admin.test.ts`)
- **Acceptance:**
  1. **Players list (admin only).** The players section (ADM-003) has a **"Klub"** filter that shows
     only the marked players (ADM-018), a count of the marked players, and a small badge next to a
     marked player's name. None of it is on a public page, the TV or a public endpoint (PRV-001 item 5).
  2. **Import.** The player import (REG-007 item 2) accepts an optional fourth cell **"Klub"**
     (`áno` or `nie`, `ano` accepted; empty or missing is `nie`) that sets the mark of the imported player. An unknown
     value makes that row invalid with its own reason, like the other import errors; the other rows
     are not affected.
  3. **Start dialog warning.** When the admin starts a division (DIV-004 item 3), the start
     confirmation warns when club players would be more than a quarter of a group's players. It is a warning only: the admin may start anyway or regroup by hand (DIV-007).
     Nothing spreads club players across groups automatically.
     **After the draw**, the same check also shows on the admin groups board (DIV-007) until the groups
     are locked (DIV-008), applied to the real drawn groups with the same threshold (strictly more than
     a quarter of the group's players). Each warning names the group and its count of club players. It
     updates live after a swap or move, is a warning only and never blocks the lock. It is admin only: none of it is on a public page, the TV or a public endpoint
     (PRV-001 item 5).
  4. **Bracket preview.** The bracket preview (BRK-004) has a **"Preskočení"** row for each group
     that lists the group's skipped club players (BRK-002 item 3) and the eligible player who moved
     up into each spot they would have taken.
  5. **Player card.** The marked player's own player card, the page reached with their personal link
     (DSH-006), shows the note **"Hráš mimo postupu"**. The note is on that card only; other public
     pages and the TV show only the standings mark "mimo postupu" (DSH-004 item 3), and the word
     "klub" is never shown (PRV-001 item 5).
  6. **Public standings cut line.** On the public Groups tab (DSH-004) and wherever the cut line is
     drawn (BRK-002 item 2), it is drawn under the last eligible qualifier, not under a fixed row, so a skipped club
     player ranked among the qualifying places sits above the line without being marked as going
     through (RUL-009 item 4, BRK-002 item 3).
  7. **Results export.** The results exports (ADM-007) list a club player with their match results
     but no rank or placing. No export shows the mark, a "Klub" column or the word "klub" (ADM-018
     item 1, PRV-001 item 5).
  8. The "Klub" filter and count become a filter by state, and the import's cell accepts one more value: ADM-022 items 6 and 7.
- **Default:** "more than a quarter" in item 3 is strictly more than a quarter of the group's players
  (a group of 4 or 5 is over from 2 club players, a group of 8 from 3). The groups are drawn only when
  the start is confirmed, so the confirmation checks what it already knows, the planned group sizes
  (DIV-005) and the players already placed in a group (DIV-006): it warns (a) for each planned group
  whose already placed club players alone are over the threshold, naming the group, and (b) when the
  division's club players are more than the sum of a quarter, rounded down, of each planned group's
  size, so no draw can keep every group under the threshold, giving the count of club players and
  that limit. The warning is shown with the start confirmation's other warnings and never blocks the
  start; after the draw the admin regroups by hand (DIV-007) (settled by default, 2026-12-20, #1326).
- **Default:** (item 3, after the draw) while the division's groups are not locked, the groups board
  checks each group as the admin sees it, with the unsaved moves and swaps of the preview (DIV-007
  item 3) applied, so a staged change that brings a group under the threshold clears its warning
  before it is saved; once the groups are locked nothing is checked. Only the per-group warnings are shown (the start confirmation's division-wide limit is not:
  once the groups exist, a division over that limit always has a group over the threshold, which is
  named). The warnings sit in one warning box above the group cards, one line per group, in the
  board's warning style; the group cards themselves do not change. The board reads each member's mark
  from the admin groups read (`GET /api/admin/divisions/:id/groups`), an admin-only endpoint
  (settled by default, 2026-12-21, #1342).
- **Default:** the import's fourth cell is always read as "Klub", ignoring case and diacritics (`áno`,
  `ano`, `Áno`, `nie`); any other non-empty value makes the row invalid with the reason code
  `CLUB_INVALID`, as `SEX_INVALID` does for the sex cell (a file that used a fourth cell for something
  else now fails on those rows). The optional header row is still recognised by its second cell, as
  today; its fourth cell may read "Klub". The mark is saved with the player in the import's one
  transaction; its one audit entry is unchanged (counts only, no names) (settled by default,
  2026-12-20, #1326).
- **Default:** in the bracket preview's "Preskočení" row, a qualifier rule per group pairs each
  skipped club player with the next eligible player of the same group; for a total for the division
  the row lists the group's skipped club players and the eligible players who took the spots in the
  cross-group comparison. When a spot stays empty (ADM-018, BRK-002 item 3) the row says that nobody
  moved up. A group without skipped club players has no row (settled by default, 2026-12-20, #1326).
- **Default:** the player card's note of item 5 comes from the ineligible flag that the personal-link
  endpoint (`GET /api/player?token=`) carries for the player's own row, never from the mark itself;
  it sits with the player's group position (settled by default, 2026-12-20, #1326).
- **Default:** in the results exports of item 7 the club player keeps every match row of the matches
  CSV, which has no rank column, and has no row in the placings CSV, the results PDF or the diplomas,
  which list placed players only, like any player without a place; the export gives no reason
  (settled by default, 2026-12-20, #1326).
- **History:** 2026-12-20: added on the owner's review of the club-player user stories, 2026-12-20
  (#1326, on top of ADM-018 from #1323): the players-list filter, count and badge; the import's
  "Klub" column; the start warning; the bracket preview's "Preskočení" row; the player card's note;
  the cut line under the eligible qualifiers; club players without rank in the exports. Item 3, the
  warning only at more than a quarter, settled by default, 2026-12-20, #1326; the other Defaults
  settled by default, 2026-12-20, #1326.
  2026-12-20: implemented via #1326. The exports Default reworded by the build to what the exports hold (the matches CSV keeps the club player's rows; the placings list placed players only) (settled by default, 2026-12-20, #1326).
  2026-12-21: owner's decision on #1337, 2026-12-21 ("Show it after draw", #1342): item 3 extended so the
  club-player warning also shows on the admin groups board after the draw, until the lock. Its board
  Default settled by default, 2026-12-21, #1342. Status back to accepted until #1342's build.
  2026-12-21: item 3 after the draw implemented via #1342; status implemented.
  2026-12-28: owner's decision (#1648, spec #1666): item 8 refers to the three states. Status back to accepted until its
  build, after the event.
  2026-12-28: item 8 delivered by #1671; status implemented.

### ADM-020 The console links to the tournament's public page, TV mode and buffet, and to the manual
- **Status:** implemented
- **Delivered by:** #1401, #1469 (`apps/web/src/features/admin/console/AdminConsole.tsx`; `apps/web/src/features/tournament-site/HeaderMenu.tsx`; tests `AdminConsole.test.tsx`, `e2e/admin-console.spec.ts`)
- **Acceptance:**
  1. Once a tournament is chosen (ADM-011), the console shows "Verejná stránka" (`/t/<id>/tables`, DSH-001), "TV režim"
     (`/t/<id>/tv`, DSH-007) and "Bufet" (`/t/<id>/buffet`, BUF-002) for that tournament. Without a chosen tournament
     it shows none of the three.
  2. "Návod" (`/navod`, DSH-011) shows on every console screen, with or without a chosen tournament.
  3. The chosen tournament's referee link reads "Rozhodca", with no arrow or other icon, and shows together with the
     links of item 1. "Odhlásiť sa" and both links back to the tournament list (ADM-011) stay. There is no
     link to the public list `/turnaje`.
  4. On a desktop the links stand in the console header bar itself, on the right, in the order "Verejná stránka", "TV
     režim", "Bufet", "Rozhodca", "Návod", then the admin's name and "Odhlásiť sa". There is no row of links under the
     header, on any width; "Odhlásiť sa" is a plain button there, not the small sign-out menu of DSH-015 item 2. Where
     the links do not fit, they all fold into one "Menu" button in the header that opens a stacked list in the same
     order: the tournament header's menu (DSH-012, DSH-015), with the same look. Each entry and the button are at least
     44 px tall and wide, the menu closes when an entry is picked or on Escape, and the page does not overflow
     horizontally at 390 px or any other width down to 320 px. Default: the links fold at the tournament header's
     breakpoint (below 1200 px, DSH-012 item 2); "Odhlásiť sa" is then the last entry of the menu; below 430 px the
     button shows its icon only, its name kept for screen readers. Default: the admin's name is not an entry of the
     menu: it shows in the header as before (hidden at 760 px and narrower), cut off with an ellipsis where room is
     short. The console's row of sections is not changed.
  5. Default: the links open in the same tab, except "TV režim", which opens in a new one (it is put on the projector
     while the console stays open).
  6. Slovak labels come only from `apps/web/src/locales/sk/`.
- **History:** 2026-12-22: new, owner's decision on #1397 (epic #1396). Items 4 and 5 settled by default, 2026-12-22.
  2026-12-22: delivered by #1401; status implemented.
  2026-12-22: owner's decisions on #1469 (the issue and the owner's replies in its comment): items 3 and 4 — the links
  move into the header bar on the right, "Rozhodca" stands next to "Bufet" without the arrow, and where they do not fit
  they fold into one "Menu" instead of a scrolling row. The breakpoint, "Odhlásiť sa" in the menu, the icon-only button
  and the admin's name settled by default, 2026-12-22, #1469. Status back to accepted until #1469's build.
  2026-12-22: delivered by the build of #1469; status implemented.

### ADM-021 The organiser marks who has arrived
- **Status:** implemented
- **Delivered by:** items 1 to 7 by #1477 (`players.arrived_at`; `setArrived` in `apps/server/src/modules/registration/service.ts`, `merge.ts`; `PUT /api/admin/players/:id/arrived`; `apps/web/src/features/players/ArrivedToggle.tsx`, `PlayersScreen.tsx`; tests `arrived.test.ts`, `ArrivedToggle.test.tsx`, `e2e/admin-attendance.spec.ts`); the public number of item 6 by DSH-016's issue; item 8 by #1478 (DIV-001 item 7, DIV-004 items 3 and 6, DIV-012 item 2; `apps/server/src/modules/divisions/__tests__/present-players-start.test.ts`, `e2e/admin-division-present.spec.ts`)
- **Acceptance:**
  1. A registered player must also turn up: at the desk they say their name and the organiser ticks **"Prítomný"** in the
     players list (ADM-003). One tap marks the player, another tap takes the mark back; neither asks for confirmation.
     The app sends the player nothing and a player cannot mark themselves.
  2. The mark is stored as the arrival time in the column `players.arrived_at` (timestamp with time zone, nullable, no
     default; empty means not present), with its own migration. Players stored before the migration are not present.
  3. Only an active player can be marked; marking a pending, waitlisted or withdrawn player is refused (409
     `INVALID_STATE`, field `arrived`) and their row has no button. Such players are in none of the counts below.
  4. A player the admin adds by hand (REG-007 item 1) is present at once, whenever they are added; the admin can take the
     mark back. Players who registered by QR and imported players (REG-007 item 2) are not present until ticked.
     Default: a player added by hand who lands on the waitlist is not present, and accepting a player (REG-005) does not
     mark them.
  5. Above the list the counter "Prítomní X / Y" shows the present and all active players of the tournament, whatever the
     search and the filters show.
  6. Only the organiser's console shows who is present (PRV-001 item 7). The referee and buffet screens and their answers
     do not carry it. The public page and the TV show the number of present players only (DSH-016).
  7. Every change of the mark writes an audit entry with the player's id and no name (ADM-005).
  8. A player who is not present counts in no category and is not drawn into groups: DIV-001 item 7, DIV-004 items 3
     and 6, DIV-012 item 2.
- **Default:** the button stands beside the player's name, so on a phone (390 px) it is reached without scrolling the table
  sideways; it is at least 44 px tall, shows its state in text as well as colour, and shows the arrival time (hours and
  minutes) once ticked. Marking a player who is already present changes nothing and keeps the first time, so two
  organisers can tick at once. Merging duplicates (REG-004) keeps the earlier arrival time of the two. A player who is
  withdrawn keeps the stored time but counts nowhere. Taking the mark back after the player's category has started
  changes no group, match or standing; leaving the tournament is a withdrawal (DIV-009). The button is a column of its own
  before the name; on a phone the decorative initials are left out so the name fits beside it. Deleting a player who keeps
  results (PRV-004) clears the arrival time, and the anonymous row has no button and is in no count. A merge gives a kept
  record that is not active no arrival time (settled by default, 2026-12-24).
- **History:** 2026-12-24: new, owner's decision (#1476, epic #1475): the tick at the desk, the arrival-time column (an
  approved schema change, merged before the 27 December freeze), a player added by hand is present at once, attendance
  visible to organisers only, players who are not present left out of the categories. 2026-12-24: owner's decision (#1483,
  epic #1482): the number of present players is public (item 6).
  2026-12-24: items 1 to 7 delivered by #1477; status stays accepted (item 8, #1478). The Default's
  last four sentences (the button's place, deleted players, merges) settled by default, 2026-12-24.
  2026-12-24: item 8 implemented via #1478; status implemented.

### ADM-022 A player's state is Off, Klub or SSTZ
- **Status:** implemented
- **Delivered by:** item 9 by #1668 (`memberState` and `memberStateColumns` in `apps/server/src/modules/registration/schema.ts`, migration 0033; test `apps/server/src/db/__tests__/member-state-migration.test.ts`); items 1 to 5 and 8 on the server by #1669 (`setMemberState` in `apps/server/src/modules/registration/service.ts`, `leaveCategory` in `apps/server/src/modules/divisions/relocate.ts`, `PUT /api/admin/t/<id>/players/:id/state`; tests `apps/server/src/modules/divisions/__tests__/pools.test.ts`, `apps/server/src/modules/public/__tests__/public-fields.test.ts` for item 5); the toggle of item 1 and items 6 and 7 by #1671 (`ClubToggle.tsx`, `PlayersScreen.tsx`, `ImportDialog.tsx` in `apps/web/src/features/players/`; `state` on `GET …/players` and `mapImportState` in `service.ts`; tests `apps/web/src/features/players/__tests__/ClubToggle.test.tsx`, `ClubFilter.test.tsx`, `ImportClub.test.tsx`, `apps/server/src/modules/registration/__tests__/club-players-admin.test.ts`, `e2e/club-players.spec.ts`)
- **Acceptance:**
  1. The club-player toggle of the players list (ADM-018) becomes a toggle with three states: **Off / Klub / SSTZ**. All three
     stay available side by side:
     - **Off:** a normal player in the normal pool.
     - **Klub:** a club player in the normal pool. They play their group matches normally and are ranked, but never advance:
       the next eligible player takes the place, and they get no final placing or diploma. Every rule of ADM-018 and ADM-019
       stays as it is.
     - **SSTZ:** the player is in the SSTZ pool (DIV-015), plays only there, and advances as usual.
  2. The organiser can set any state by hand for any active, pending or waitlisted player, whatever the check against the
     register found (DET-011).
  3. A change to or from "SSTZ" takes the player out of their category and group in the same transaction, clears a mark of
     "moved by hand" and puts them into the latest phase of the other pool. The attendance mark stays.
  4. That change is refused (409 `INVALID_STATE`, field `state`) once the player has played a match, or when the locked group
     they leave would keep fewer than 2 players. After the lock their unplayed matches are deleted, as for a move by hand
     (DIV-003). A change between "Off" and "Klub" follows ADM-018.
  5. The state is for the organiser only, as PRV-001 item 5 says of the club mark, and the public-fields test covers it: no
     public page, TV, referee or buffet answer and no export carries it. The public sees only the name of the category a
     player plays in, and the "mimo postupu" mark of a club player.
  6. The "Klub" filter and count of the players list (ADM-003 item 5, ADM-019 item 1) become a filter by state, with a count
     of each.
  7. The import's fourth cell (REG-007 item 4) also accepts `sstz`, ignoring case; `áno` still means "Klub", and `nie` or an
     empty cell means "Off".
  8. Each change writes an audit entry with the player's id and the state before and after, without a name.
  9. The state is stored in `players.member_state`, enum `off`, `club`, `sstz`, not null, default `off`. It replaces
     `players.club_player`; existing club players become `club`. The old column is dropped one release later, so that a
     rollback still works. By the owner's decision of 2026-12-28 the migration is merged before the 29 December event, as an
     exception to the no-migration rule after the 27 December freeze (ADR 0010); it only adds, so the previous image still runs.
- **History:** 2026-12-28: new, owner's decisions (#1648): the three states (27 December), one column with three values, and a
  state only organisers see. The owner approved this text as a draft, 2026-12-28 (#1666). 2026-12-28: owner:
  "klub player gets to play normally but doesnt advance": item 1 says so in full; no change to ADM-018. 2026-12-28: owner's decision:
  the SSTZ work is needed before the 29 December event, migration included (item 9).
  2026-12-28: item 9 delivered by #1668.
  2026-12-28: items 1 to 5 and 8 on the server by #1669. Settled by default, 2026-12-28, #1669: a change to or from "SSTZ" is
  refused for a withdrawn player and once the category is in its play-off or completed (409, field `state`), and a started,
  given or retired match counts as played, as for a move by hand (DIV-003).
  2026-12-28: the toggle of item 1 and items 6 and 7 delivered by #1671; status implemented. Settled by default, 2026-12-28,
  #1671: the toggle asks before every change to or from "SSTZ", because another tap does not bring the group and the matches
  back; the toggle is not shown on the row of a deleted player.

### ADM-023 The admin downloads a full copy of the database and can restore one
- **Status:** implemented
- **Delivered by:** all items by #1649 (`apps/server/src/modules/database/`, routes under `/api/admin/system`; `apps/web/src/features/system/`, `apps/web/src/routes/admin.system.tsx`; the snapshot reads' lock in `apps/server/src/lib/db.ts`; `pg_dump` and `pg_restore` in the `Dockerfile`; tests `apps/server/src/modules/database/__tests__/database-copy.test.ts`, `apps/web/src/features/system/__tests__/SystemScreen.test.tsx`, `e2e/admin-system.spec.ts`)
- **Acceptance:**
  1. The console has a section **"Systém"** with three things: take and download a full copy of the database now
     (**"Záloha teraz"**), restore such a copy, and a list of the recent exports and imports. It is in the organiser console
     for now; it moves to the platform admin's own area when the admin and the organiser are split (#1377).
  2. **Export.** One tap makes a fresh, full copy of the database and downloads it to the admin's device. The file holds
     everything needed to restore it later: every tournament, player, match, account, setting and audit entry. It is **plain,
     not encrypted**; the owner stores it, and the app sends it to no third party and keeps no copy. The export works at any
     time, also while matches run, and changes nothing in play.
  3. **Import.** The admin chooses an exported file and the database is replaced by its content: what was in the database
     and is not in the file is gone, except the audit entries of exports and imports (item 7). It is refused, and nothing changes, while **any match of any tournament is being played**
     (`409`, `MATCH_IN_PROGRESS`) and while another export, import or database migration runs (`409`, `SYSTEM_BUSY`).
     The check and the replacement are one step, on every app server at once: a match start, a tap or a registration sent
     meanwhile waits for the end or is answered `503`; none is accepted and then lost.
  4. An import replaces everything or nothing: when any step fails, the database is exactly as before.
  5. The file is checked before anything is replaced. A file that is not such a copy, is damaged or is empty is refused
     (`400`, `BACKUP_INVALID`), a file over the size limit too (`400`, `BACKUP_TOO_LARGE`), and so is a copy made by a newer
     version of the app than the one running (`409`, `BACKUP_NEWER_VERSION`). A copy made by an older version is restored and
     brought up to the running version's database structure in the same step.
  6. The server never runs SQL or commands found in the file: it takes only the rows out of it, into the tables that the
     app's own migrations create.
  7. Every export and every import writes an audit entry (ADM-005): who, when and the size in bytes, never a file name or
     any content. The import's entry is written into the restored database, so it is still there afterwards. The list of
     item 1 shows these entries, newest first.
  8. Only a platform admin (ADM-010) sees the section and may use its routes: `401` without a console session, `403` for an
     organiser. The copy holds every organiser's tournaments and accounts, which ADM-011 item 4 keeps from other
     organisers. The admin of the first event is a platform admin. There is no public route.
  9. After an import the open public pages and TV screens show the restored data without being reloaded by hand: the event
     number of every table (LIV-001) is raised above every number sent before, and each table sends an update, also one that the import removed.
- **Default:** (settled by default, 2026-12-28)
  Place: `/admin/system`, beside the tournament list and the approvals, because it acts on the whole database and must also
  work on a new server that has no tournament yet.
  Format: a PostgreSQL 16 `pg_dump` in custom format, the same as the dumps of PLT-007, so either can be restored on this
  screen or with `compose/restore.sh`. The file is named `choppa-<YYYYMMDDTHHMMSSZ>.dump`; `compose/restore.sh` wants it renamed
  to `<stack>-<YYYYMMDDTHHMMSSZ>.dump` with mode 600, and a dump from the PLT-007 bucket is decrypted before it is used here. The server finishes the copy and checks that `pg_dump`
  succeeded before it answers, so a broken file is never handed out.
  "Záloha teraz" and the export are one action: nothing is stored on the server, because a plain copy there would hold
  personal data outside the owner's hands. PLT-007's encrypted dumps go on by themselves and are not in the list.
  Before an import: the screen first downloads a fresh copy of the current database, and does not start the import when that
  fails; restoring this copy undoes the import, apart from what was written in the moments between the two. The confirmation
  says what is replaced (the audit log too), that everybody has to sign in again, and what comes back (PRV-004 item 5); the
  admin types `OBNOVIŤ` to go on, and the focus starts on Cancel.
  A copy taken while matches ran brings them back as running, with their score. The answer to the import says how many; they
  must be finished or cancelled before the next import, also before one that undoes this one.
  Accounts, roles, passwords and PINs are those in the file. Sessions, password-reset and verification codes, stored replies and
  rate-limit counters in the file are not restored, so access that ended since cannot come back; everybody signs in again,
  except the admin who imports, when the file holds a platform admin with the same e-mail. The referees and the buffet enter
  their PIN again too: the PIN is the one in the file, but no PIN sign-in from before the import is accepted (ADM-004). The accounts of the
  server's `.env` are created when missing and made platform admins again, as at every start (ADM-001 item 3).
  The entries of earlier exports and imports are carried over into the restored database, so the list stays complete. The list shows the
  newest 20, with the kind, the time, the admin's e-mail and the size.
  Limits: a file of at most 50 MB (Cloudflare refuses requests over 100 MB) and 2 GB unpacked; 20 exports and 20 imports per admin in 10
  minutes, then `429` with the seconds to wait (PLT-004 item 2). An import that is not finished after 80 seconds is undone and
  answers `503` (`SERVER_BUSY`), because Cloudflare gives up after 100 seconds. An export is never refused because of a match, an
  import or a migration: when an import runs it waits for its end. An export over 50 MB is still downloaded, and the screen says
  that it can be restored only with `compose/restore.sh`.
  Both are `POST` requests with a request id. A repeated import with the same request id gets the first answer and runs
  nothing (the answer is stored in the restored database, in the same step); a repeated export makes a new copy, and its content is never stored as a reply (PLT-001 item 2).
  A match "is being played" from its start until it is completed, given as a walkover, retired or cancelled; a called match does not count.
  Not in the file: uploaded pictures and diploma files, which are in Cloudflare R2 (ADM-017, SPN-003); the copy holds only their
  addresses there. The stored copies of the PINs and personal links can be shown again only on a server with the same key (PLT-013); the PINs and links themselves keep
  working.
- **History:** 2026-12-28: new, owner's decision, 2026-12-28 (#1649): production was lost on 25 December and the backups
  could not be read (#1634), so the owner wants a full copy in hand at any time. The owner's answers: in the organiser
  console for now; export plain and always allowed; import refused while any match or anything else runs, and audited; "backup now" and
  a list: yes, read here as an immediate download and a list of exports and imports; built before the event. Item 8 follows the issue ("for the platform admin only") and ADM-011 item 4. The Default
  settled by default, 2026-12-28. 2026-12-28: owner's answers to the readings in PR #1673: platform admins only; "Záloha teraz" as a plain
  download with a list of exports and imports; ADR 0009 amended. 2026-12-28: delivered by #1649; status implemented.
