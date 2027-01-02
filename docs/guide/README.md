# User guide

One page per module the admins, referees or players can use, written from the specs by the PR that changes them
when the first user-facing requirement of that module is implemented (FAC-005). The quick start
(`quick-start.md`) arrives with the scaffold.

## Start here: one page per module
Each module page says what the module is for, how to do each task step by step, what the screen shows, what to do
when something goes wrong, and what is not built yet (with its issue). It links the detailed pages below.

| Module | Page | Detailed pages |
|---|---|---|
| Setting up the event (ADM-002, ADM-004, TAB-001, DIV-010, SPN-006, SPN-011) | [event-setup.md](event-setup.md) | [admin-tournament.md](admin-tournament.md), [admin-tables.md](admin-tables.md), [admin-match-formats.md](admin-match-formats.md), [admin-sponsors.md](admin-sponsors.md), [admin-support.md](admin-support.md), [admin-lifecycle.md](admin-lifecycle.md) |
| Registration (REG) | [registration.md](registration.md) | [admin-registration.md](admin-registration.md), [player-registration.md](player-registration.md), [admin-players.md](admin-players.md), [admin-detections.md](admin-detections.md), [admin-import.md](admin-import.md), [admin-review-waiting.md](admin-review-waiting.md), [admin-duplicates.md](admin-duplicates.md), [admin-withdraw-player.md](admin-withdraw-player.md) |
| Divisions and groups (DIV) | [divisions-and-groups.md](divisions-and-groups.md) | [admin-divisions.md](admin-divisions.md), [admin-division-stages.md](admin-division-stages.md), [admin-groups.md](admin-groups.md) |
| Tables and the control room (TAB) | [tables-and-control-room.md](tables-and-control-room.md) | [admin-control-room.md](admin-control-room.md), [admin-tables.md](admin-tables.md) |
| Referee scoring (SCO) | [referee-scoring.md](referee-scoring.md) | [referee-matches.md](referee-matches.md) |
| Playoffs (BRK) | [playoffs.md](playoffs.md) | [admin-bracket-preview.md](admin-bracket-preview.md) |
| Dashboard and TV (DSH) | [dashboard-and-tv.md](dashboard-and-tv.md) | [public-dashboard.md](public-dashboard.md), [tv-mode.md](tv-mode.md), [player-page.md](player-page.md) |
| Admin console and audit log (ADM) | [admin-console.md](admin-console.md) | [admin-sign-in.md](admin-sign-in.md), [admin-audit-log.md](admin-audit-log.md), [admin-system.md](admin-system.md) |
| Exports and diplomas (ADM-007, ADM-008) | [exports-and-diplomas.md](exports-and-diplomas.md) | [admin-exports.md](admin-exports.md) |
| Privacy and deleting a player (PRV) | [privacy.md](privacy.md) | [admin-delete-player.md](admin-delete-player.md), [player-registration.md](player-registration.md) |
| Platform: deploy, health, backups (PLT) | [platform-operations.md](platform-operations.md) | [quick-start.md](quick-start.md), [rehearsal-auto-play.md](rehearsal-auto-play.md), [runbooks](../runbooks/README.md) |

The live system (LIV) and the Slovak language (I18N) have no page of their own: what they mean for the owner is in the
pages above (the screens' live updates and their fallback every 3 seconds; Slovak text, sorting and accent-insensitive
search).

## Light or dark, on every screen
The app opens dark. The sun or moon button at the right of every page's header (the public pages, the player's page, registration,
referee, buffet, the console and the sign-in) switches between dark and light; on the TV it is in the top panel with the
controls that fade out. The choice is one for the whole app and is kept in that browser, so it stays when you go to another page
or come back later (PLT-012 item 5, #1709).

## Every page
Pages:
- `event-setup.md`: module page: setting up the event on **Nastavenie**, in order, from the details to starting the tournament.
- `registration.md`: module page: opening registration, the QR code, what a player does, the admin's player tasks.
- `divisions-and-groups.md`: module page: a division's stages, from the split to locking the groups.
- `tables-and-control-room.md`: module page: what the queues do by themselves and the admin's tasks on the board.
- `referee-scoring.md`: module page: the short referee flow from the PIN to the confirmed match, and what to do when it goes wrong.
- `playoffs.md`: module page: from the qualifier rule to completing a division.
- `dashboard-and-tv.md`: module page: the public tabs, the TV on the projector, the player's page.
- `admin-console.md`: module page: signing in, the console's sections, the audit log, two admins at once.
- `exports-and-diplomas.md`: module page: downloading the results and printing the diplomas.
- `privacy.md`: module page: what the app does for privacy, deleting a player, what is not built yet.
- `platform-operations.md`: module page: deploy and rollback, `/health`, the rehearsal tools, backups (not built yet).
- `admin-divisions.md`: the divisions screen: the age timeline, create, rename, age range and sex rule, split, merge, the small-division warning.
- `admin-division-stages.md`: moving a division through its stages: start and lock, with their confirmations (DIV-004 AC1-2).
- `buffet.md`: the buffet page: signing in with the buffet PIN and your name, the player table and search, scanning a player's QR code, confirming each serving of a player's food and undoing the latest (BUF-002, BUF-004 to BUF-006, BUF-009).
- `admin-tournament.md`: the setup screen: the tournament's name, venue and date (ADM-002 AC1), the referee PIN (ADM-004) and the buffet PIN (BUF-001).
- `admin-tables.md`: the tables panel on the setup screen: numbered buttons to add and remove tables, the 2 to 10 limit, why a button is off (TAB-001 item 1).
- `admin-sponsors.md`: the sponsors panel on the setup screen: adding, editing, ordering and deleting sponsors, and their logos (SPN-006).
- `admin-support.md`: the support panel on the setup screen: the bank details, the QR code and the bank-app test (SPN-011).
- `admin-registration.md`: the registration window on the setup screen: open and close, the QR code and address, print, projected view (REG-001 item 1).
- `admin-lifecycle.md`: starting and completing the tournament on the setup screen, with the confirmation and the warnings (ADM-002 item 2).
- `admin-match-formats.md`: the sets of a match, per stage and per playoff row counted from the final, and per division (DIV-010).
- `admin-sign-in.md`: admin sign-in, organiser sign-up and the pending screen, platform-admin approvals, forgotten password, email verification.
- `admin-groups.md`: the groups page: the multi-select division toggles and the stacked divisions (DIV-013 items 1 to 3), the live standings during the group stage (DIV-013 item 4), moving and swapping players with a preview and a save (DIV-007 AC1 to AC3), locking the groups and reading the schedule (DIV-008 AC1).
- `admin-detections.md`: the console's **Detekcie**: who was found in the SSTZ register, the filters and search, the check's buttons and the manual switches (DET-006, DET-011).
- `admin-players.md`: the players list: search, division filter, the check-in desk (marking who has arrived), adding and editing a player, showing or replacing a player's link ("Odkaz a QR", "Nový odkaz"), bulk moving, the filter for players in no category or group and placing them by hand (DIV-014), marking club players (ADM-003, REG-007, DIV-003, ADM-018, ADM-021).
- `admin-import.md`: importing players from a pasted list or a CSV or text file: the preview of every row, the parent confirmation and the confirmed save (REG-007 AC2).
- `admin-duplicates.md`: the possible duplicates (same name, age and sex): the one merge button, the earlier record preset to stay, swapping it, and what a refusal says (REG-004 item 2).
- `admin-review-waiting.md`: reviewing the pending and waitlisted players: accepting or refusing them, and what a refusal says (REG-005, ADM-003).
- `admin-audit-log.md`: the audit log: what it shows, the filters by match, player and kind, and the paging (ADM-005).
- `admin-system.md`: the **Systém** section: a full copy of the database as a download, putting one back, and the list of both (ADM-023).
- `admin-bracket-preview.md`: the bracket preview: the qualifier rule (per group or a total), the qualifiers and the green cut line, the orange tie for the last spot with its flashing notice and decider choice, the seed draw, both bracket modes with the match counts, confirming, and the final placings with completing the division (BRK-002 item 2, BRK-003 item 1, BRK-004, BRK-006 item 1).
- `admin-control-room.md`: the control room board: every table's status, live match and queue, kept live (TAB-006 item 1); open issue flags with resolve (TAB-006 item 2); taking a table out of service and back (TAB-001 item 2); moving, reordering and swapping queued matches (TAB-004); taking over a match in play (SCO-004 item 3).
- `admin-exports.md`: the division exports: the final placings CSV, the results PDF and the top three's diplomas; when they are ready, their columns and pages, the embedded font (ADM-007, ADM-008), and the console's **Export** screen that downloads them and prints the diplomas.
- `admin-delete-player.md`: deleting a player's data on request: the button and its confirmation on the players screen, what is removed or anonymised, the placeholder name, the refusals (PRV-004 items 1 and 3).
- `admin-withdraw-player.md`: withdrawing a player: the confirmation, what it does before and after the groups lock (REG-007, DIV-009).
- `referee-matches.md`: the referee's match list and starting a match (SCO-002, SCO-003).
- `public-dashboard.md`: the public site's Zápasy, Skupiny, Play-off, Víťazi and Hráč tabs: filters and search, group tables, fixtures and the cut line, the bracket diagram with the third-place match, the match in play and the finalists' paths, the player's own view (DSH-001, DSH-003, DSH-004, DSH-005, DSH-006, DSH-017).
- `tv-mode.md`: the TV screen for the projector: what it shows, the score as a tennis-style overlay (a column per set, the serve dot) and the running set and match time, the rotation (standings pages of whole groups, one division's bracket per round), every page fitting 1920×1080, the **Na celú obrazovku** fullscreen toggle and the **Späť na turnaj** link, steering the rotation (pause, dots, page time, hiding a page, keys), the projector mode and its toggle, the time-out countdown (DSH-007 items 1 to 18; LIV-006 item 3; SCO-009 item 1; SCO-014 item 2).
- `load-test.md`: the load test for 250 viewers and 10 referees, and the tap-to-screen delay it reports (LIV-010, LIV-008); details in `load/README.md`.
- `player-registration.md`: the player registration form: the required fields, the optional phone and e-mail, and the data-use notice with the deletion link (REG-002 item 2, PRV-002).
- `player-page.md`: the player page from the personal link: the group place, the matches, the next match and the called banner (DSH-006, REG-003, TAB-005).
- `offline-app.md`: the app on a phone without signal: what still opens, what never is stored, and what to do when a phone shows an old version (PLT-010 item 2).
- `quick-start.md`: setting up a development machine.
- `rehearsal-auto-play.md`: the rehearsal auto-player: playing the called matches through the referee endpoints so the TV, standings and bracket move (PLT-011 item 2).
