# Roles, screens and flows

> Background and design, imported from the 14 December 2026 hand-over. The testable requirements are in `docs/specs/`: `registration.md`, `divisions.md`, `scoring.md`, `admin.md`, `playoffs.md`, `dashboard.md` and `tables.md`. Where this page and a spec differ, the spec decides (ADR 0002).


## Roles
- **Admin**: email + password (Better Auth). Two accounts on event day. Everything: create the tournament, manage players, referees and tables, generate groups and bracket, override any score, advance stages, delete a player's data, take over any locked match (ADM-001, ADM-002, SCO-004 AC3).
- **Referee**: no account. One shared PIN set by the admin. Can score the matches that are called, in play or queued on a table (SCO-002), and can correct a completed match until the admin finishes that stage (SCO-012 AC1). Types their name when starting a match (SCO-003).
- **Player / spectator**: no login. Registers by QR code, opens a personal link, watches the dashboard.
- Every user record has a `role` column. All accounts are `admin` for now; an Organiser role comes later (ADM-001 AC2).

## Registration (public)
1. The admin opens registration. The QR code and short URL encode the tournament's stable `/t/<id>/register` (no key); the setup screen always shows them. While the window is open the public header shows a **Registrácia** button to the same form. Closing the window stops registrations at once; reopening uses the same address (REG-001, DSH-012).
2. The form asks for name, age and sex, plus phone or email only if the admin turns them on (both optional). It states why the data is collected, that names and results are kept for the tournament history, and how to ask for deletion. Under 16, a parent or guardian must confirm with a checkbox (REG-002 AC1, AC2, AC6). Cloudflare Turnstile and per-IP rate limiting protect it (REG-002 AC3, AC4).
3. The player lands on a confirmation page with a personal link `/player?token=...` (128-bit token, stored as a hash and an encrypted copy), shown as URL and QR code. It shows group, matches and table calls, and a banner when called (REG-003, DSH-006).
4. Duplicate guard: a registration with the same name (ignoring case and diacritics), age and sex is accepted but flagged; the admin can merge the pair (keeping one record, the earlier one preset) or delete one (REG-004). Optional player cap, waitlist and approval mode (default instant entry) (REG-005).
5. Everyone goes into the shared pool (REG-006).

## Admin console
- Tournament setup: name, date, venue, divisions, match format per stage and per playoff row counted from the final (DIV-010), table numbers (2 to 10, picked as numbered buttons), tiebreakers, registration settings (ADM-002, TAB-001).
- Players: list, search, edit, withdraw, show or replace a personal link, merge duplicates, bulk import, export, move between divisions, delete a player's data on request (ADM-003, REG-004, REG-007, PRV-004).
- Referees: set and change the shared PIN, 4 to 8 digits. Changing it signs every referee out (ADM-004, SCO-001 AC2).
- Divisions and groups: suggested splits from the pool, start a division, group size or count, random shuffle, pre-assigned and pinned players, swap, move, preview, lock (DIV-002 to DIV-008).
- Bracket: qualifiers, cross-group ranking, tie decider, bye or play-in mode with match-count preview, confirm. There are no seed swaps (BRK-002 to BRK-004).
- Live control room: table board, each table's queue, drag between queues, reassign, reorder, table out of service, issue flags, lock takeover (TAB-004, TAB-006, SCO-010).
- Results: edit any match, audit log, CSV and PDF export (names and results only, ADM-007), printable diplomas for the top three per division, A4 portrait, layout from the v0 design (ADM-005, ADM-006, ADM-008).

## Referee flow (phone)
1. Enter the shared PIN. Session lasts 12 hours. A device with 5 wrong attempts within 10 minutes is refused until 10 minutes have passed since its first wrong attempt. The shared venue address is never locked (SCO-001 AC1, AC3, Default). A PIN change signs everyone out (SCO-001 AC2). A referee can sign out from the header (SCO-001 AC8, DSH-015).
2. Home screen lists the matches that can be scored, each table's next matches first (SCO-002). Pick a match, type your name, set the players' sides and circle the first server (SCO-015), tap **Start match**. The first device to start locks the match and it shows as live; a second device gets "already live" (SCO-003). The lock expires after 2 minutes with no tap from the locking device (SCO-004 AC1). If a called match is not started when its no-show timer runs out (10 minutes by default), the referee is prompted to record a walkover (SCO-011).
3. Score by tapping the panel of the player who won the point. Large panels, undo always visible, serve indicator (SCO-005).
4. At a valid finished set (11 or more with a lead of 2) the app asks "Finish this set?". Confirming stores the set and opens the next one, unless that set wins the match (SCO-006). When a player has the sets needed (2 of 3, 3 of 5, 4 of 7) a popup asks to finish the match (SCO-007).
5. Undo steps back one point at a time and can reopen a confirmed set (RUL-003, SCO-008). Timeout starts a one-minute full-screen countdown (SCO-009). Walkover and retirement need a confirmation (SCO-010 AC1, AC2). Flag an issue (injury, dispute or table problem): there is no note, and the flag stores the referee's name (SCO-010 AC3).
6. If a phone dies, another referee opens the match and takes over. A live lock needs a confirmation screen; an expired lock does not. The takeover is logged. The admin can always take over (SCO-004 AC2, AC3, Default).
7. After finishing, the app returns to the match list. A referee can edit a completed match until the admin finishes that stage (SCO-007 AC3, SCO-012 AC1).

## Dashboard and TV mode
- One public site, no login, updated live over WebSockets. Tabs: Tables, Matches (filter, search by name, ignoring diacritics), Groups (standings and fixtures; a group shows once it is locked), Playoffs (a proper bracket diagram with columns for rounds and connector lines, one per division, never cards), Player view (DSH-001 to DSH-006).
- TV mode (1920x1080 projector, plain browser): one card per table with status, the players, referee name once started, sets won, points in the current set, every finished set's score and duration, a running set timer and total match time (from server timestamps), a timeout countdown, and the next few games of that table's own queue (DSH-002, DSH-007 AC2). More than 6 tables are split evenly over two pages that alternate (DSH-007 AC3). The screen rotates: tables (every 15 s per page when there are two pages); every 2 minutes the group standings for 20 s (not for a division with a confirmed bracket), then, when playoffs exist, the bracket diagram for 40 s; then, when there are sponsors, the sponsors page for 20 s; then back to the tables (DSH-007 AC4, SPN-008). It runs by itself; a person at the TV can pause it, open a page, change the page times and hide pages, on that TV only (DSH-007 AC8 to AC16). Full names are shown. No sound. If the connection drops it keeps the last data and shows a small offline badge (DSH-007 AC5, AC6; LIV-006).

## Event day
Kids check in and play, adults check in and play (registration stays open for other divisions), then diplomas are printed and handed out. Players are called by phone banner, TV and an announcer. Printed group sheets are the fallback if the venue network fails.
