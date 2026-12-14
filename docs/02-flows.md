# Roles, screens and flows

> Background and design, imported from the 14 December 2026 hand-over. The testable requirements are in `docs/specs/`: `registration.md`, `scoring.md`, `admin.md`, `dashboard.md` and `tables.md`. Where this page and a spec differ, the spec decides (ADR 0002).


## Roles
- **Admin**: email + password (Better Auth). Two accounts on event day. Everything: create the tournament, manage players, referees and tables, generate groups and bracket, override any score, advance stages, delete a player's data, take over any locked match.
- **Referee**: no account. One shared PIN set by the admin. Can open and score any match and edit all matches. Types their name when starting a match.
- **Player / spectator**: no login. Registers by QR code, opens a personal link, watches the dashboard.
- Every user record has a `role` column. All accounts are `admin` for now; an Organiser role comes later.

## Registration (public)
1. The admin opens registration. The QR code and short URL encode `/register?t=<registration key>`. The key stops working when the window closes; the link can be kept private.
2. The form asks for name, age and sex, plus optional phone or email if enabled. It states why the data is collected, that names and results are kept for the tournament history, and how to ask for deletion. Cloudflare Turnstile and per-IP rate limiting protect it.
3. The player lands on a confirmation page with a personal link `/player?token=...` (128-bit token, only its hash stored), shown as URL and QR code. It shows group, matches and table calls, and a banner when called.
4. Duplicate guard: same name and age warns; the admin can merge or delete. Optional player cap, waitlist and approval mode (default instant entry).
5. Everyone goes into the shared pool (see docs/01).

## Admin console
- Tournament setup: name, date, venue, divisions, match format per stage and round, table list (4 to 10), tiebreakers, registration settings.
- Players: list, search, edit, withdraw, merge duplicates, bulk import, export, move between divisions, delete a player's data on request.
- Referees: set and change the shared PIN (changing it signs every referee out). No referee accounts.
- Divisions and groups: suggested splits from the pool, start a division, group size or count, shuffle, pre-assigned and pinned players, swap, move, preview, lock.
- Bracket: qualifiers, cross-group ranking, tie decider, bye or play-in mode with match-count preview, seed swapping, confirm.
- Live control room: table board, each table's queue, drag between queues, reassign, reorder, table out of service, issue flags, lock takeover.
- Results: edit any match, audit log, CSV and PDF export, printable diplomas (open question: layout, paper size and who gets one; assumed top three per division).

## Referee flow (phone)
1. Enter the shared PIN. Session lasts 12 hours. After 5 wrong attempts in 10 minutes the device is blocked for the rest of the window. A PIN change signs everyone out.
2. Home screen lists the matches that can be scored, each table's next matches first. Pick a match, type your name, choose the first server, tap **Start match**. The first device to start locks the match and it shows as live. The lock expires after 2 minutes idle.
3. Score by tapping the panel of the player who won the point. Large panels, undo always visible, serve indicator.
4. At a valid finished set (11 or more with a lead of 2) the app asks "Finish this set?". When a player has the sets needed (2 of 3, 3 of 5, 4 of 7) a popup asks to finish the match.
5. Undo steps back one point at a time and reopens a confirmed set. Timeout starts a one-minute full-screen countdown. Walkover, retirement and flag-an-issue are available.
6. If a phone dies, another referee opens the match and takes over after a confirmation screen; the takeover is logged. The admin can always take over.
7. After finishing, the app returns to the match list. A referee can edit a completed match until the admin finishes that stage.

## Dashboard and TV mode
- One public site, no login, updated live over WebSockets. Tabs: Tables, Matches (filter, search by name), Groups (standings and fixtures), Playoffs (a proper bracket diagram with columns for rounds and connector lines, one per division, never cards), Player view.
- TV mode (1920x1080 projector, plain browser): one card per table with status, the players, referee name once started, sets won, points in the current set, every finished set, a running set timer and total match time (from server timestamps), a timeout countdown, and the next few games of that table's own queue. More than 6 tables are split evenly over two pages. When playoffs exist the screen fades to the bracket diagram, then back to the tables. Full names are shown. No sound. If the connection drops it keeps the last data and shows a small offline badge.

## Event day
Kids check in and play, adults check in and play (registration stays open for other divisions), then diplomas are printed and handed out. Players are called by phone banner, TV and an announcer. Printed group sheets are the fallback if the venue network fails.
