# Table Tennis Tournament App – Product Spec v0.3

14 December 2026

## Status

Architecture decided, ready to build. First event: 29 December 2026 in Slovakia, about 70 players, load-tested for 250 viewers. Code freeze on 27 December, dress rehearsal at the venue on 28 December. Everything in the MVP list (section 15) must work by the freeze.

Scope: built for 32–100 players and 4–10 tables, but flexible for any number of players, with a group stage followed by a playoff bracket.

| Area | Decision in v0.3 |
|---|---|
| Hosting | Self-hosted on the DkIT XCP-ng cluster (managed in XOA), exposed through Cloudflare Tunnel; Cloudflare Workers as the later target |
| Stack | React SPA (Vite) + Hono API + Postgres with Drizzle, TypeScript end to end |
| Live updates | Every tap saves the live state in Postgres and, in the same transaction, sends a per-table event (LISTEN/NOTIFY) that reaches screens over WebSockets |
| Channels | One channel per table |
| Data retention | Kept for the tournament history until a player asks for deletion; age and sex removed after the event |
| Native apps | PWA only for this event; Capacitor later; Flutter rejected |

## 1. Purpose and scope

A phone-first web app that runs a table tennis tournament end to end. Players register by scanning a QR code, referees enter results from their phones, an admin controls the event, and a live dashboard on a big screen or any browser shows tables, matches, group standings and the playoff bracket.

Out of scope for the first event: payments, native apps, multi-day leagues, doubles, player rankings across tournaments.

## 2. Roles and permissions

| Role | How they get in | Can do |
|---|---|---|
| Spectator / Player | No login. Opens the public link or scans the QR code | Register, view their own matches through a personal link, view the dashboard |
| Referee | One shared referee PIN set by the admin and given to all referees. No referee accounts or identities: the PIN is the only credential | Pick any match, start it and type their name, score it by tapping, correct scores, mark walkover or retirement. Referees can edit all matches |
| Admin | Account with email and password. Two admin accounts on event day | Everything: create the tournament, manage players, referees and tables, generate groups and bracket, override any score, advance stages, delete a player's data |

Key rule: referees can edit any match, but only one device scores a match at a time. The first device to start a match locks it, and the match shows as live. The lock expires after 2 minutes without activity. Another referee can take over immediately after a confirmation screen, and the takeover is logged. The admin can always take over. Every score change is written to the audit log.

Every user record carries a role column. All accounts are admin for the first event; a separate Organiser role comes later (section 15).

## 3. Platforms and architecture

One TypeScript codebase serves every screen from one backend, and Postgres is the single source of truth for live play.

- Mobile web (PWA) for registration, referee and admin use. Installable to the home screen, and tolerant of spotty venue Wi-Fi: referee taps queue on the phone and sync in order.
- Dashboard website, responsive, with a TV mode (large type, no controls) for a venue screen: one card per table with its status, the live match and the next games in that table's own queue. There is no shared queue.
- One codebase, one backend: a React single-page app and a Hono API, served by one Node service.
- Live updates: every tap writes the match's live state to Postgres and, in the same transaction, emits an event on that table's channel (Postgres LISTEN/NOTIFY). The server pushes the event to subscribed screens over WebSockets.
- If anything fails, the state in Postgres is the state. A screen that reconnects loads the current state and continues from the next event sequence number.
- Individual points are not kept as a history: the live state is overwritten on every tap, and only finished sets and matches are stored permanently.

A tap travels through Cloudflare to the app server, which writes it to Postgres; Postgres then sends the event back for the server to push to every screen watching that table.

## 4. Registration

Players register themselves by QR code with no login, and the admin can add or import anyone by hand.

### 4.1 QR self-registration

- The admin opens registration. The app shows a QR code and a short URL for printing or projecting. The QR code encodes a URL with a query string, /register?t=<registration key>, which the page reads to make the request. The key stops working when the admin closes the registration window.
- The player scans and sees a single form: name, age, sex, plus an optional phone or email if the admin enables it. The form states why the data is collected, that names and results are kept for the tournament history, and how to ask for deletion.
- On submit the player lands on a confirmation page with a personal link, /player?token=…. The link is stored in the browser and shown as a QR code and URL. It shows the player's group, matches and table calls.
- Duplicate guard: the same name and age in the same tournament triggers a warning; the admin can merge or delete.

### 4.2 Admin direct add

The admin can add, edit, withdraw or delete players manually, and bulk-import from a CSV file or a pasted list.

### 4.3 Controls

- The admin can open or close registration at any time, and set a player cap with an optional waitlist.
- The admin can enable approval mode, where entries wait as pending until accepted. Default: instant entry.
- The public form has a bot check (Cloudflare Turnstile) and rate limiting per IP address, because there is no login.

### 4.4 Shared registration pool

- All registrations go into one shared pool of players who are not yet in a division. The pool stays open while divisions are running, so people can keep registering during the kids' games.
- Registration for a division closes the moment that division starts (its groups are generated). Divisions start and finish independently.
- The system never places a late registrant into a division that has already started. Only the admin can add them to a group by hand.
- While a division is open, the app suggests how to split the pool into divisions from the free registered players, using the age and sex rules and the numbers in each. The admin accepts, edits or ignores the suggestion.
- The admin can keep the registration link private and open it only for a short window. When the window closes, the link stops working.

## 5. Tournament lifecycle

The tournament and each division move through their stages independently, always by an explicit admin action.

- Tournament: Draft → Running → Completed.
- Each division: Pool (open) → Started and closed → Group stage → Playoffs → Completed. One division can be in the playoffs while another is still taking registrations.
- Moving forward is an explicit admin action with a confirmation screen that shows what will be locked.
- Late withdrawals and no-shows are handled within the stage (see 6.5).

## 6. Format rules

Each division runs a balanced round-robin group stage, then a single-elimination bracket with a third-place match.

### 6.1 Divisions

Age and sex collected at registration place each player in a division. Divisions are part of the MVP; each runs its own groups and bracket, and the admin sets the division rules per tournament.

- Default divisions: kids, men 18–35, men 36–65, men 65+ and women. Age is taken as typed, with no cut-off date or birth date, and every age boundary is editable.
- All registrants sit in one shared pool. The app suggests a split from the age and sex rules and the numbers in each; the admin accepts or edits it.
- Divisions are flexible. Once registrations are in, the admin sees the count per division and can create, rename, split or merge divisions, and move players one by one or in bulk, until that division's groups are locked.
- Automatic assignment is only a starting suggestion and never overwrites a manual move.
- A division with too few players for a group stage is flagged so the admin can merge it into another.
- After groups lock, a player can still be moved if they have not played a match.

### 6.2 Group generation

- Group size is flexible. For each division the admin sets either a target group size (default 4) or a number of groups. The app splits players into balanced groups whose sizes differ by at most one: 14 players with a target of 4 become 4, 4, 3 and 3.
- Groups of fewer than 3 are never created. A division with fewer than 6 players can run as a single round-robin group or go straight to a bracket. Sizes recalculate whenever players join, leave or move.
- Players are placed by shuffle: a random draw, or a seeded draw that spreads seeded players across groups. The admin can re-run the shuffle as often as needed before groups lock.
- Pre-assigned players: before shuffling, the admin can place chosen players on purpose, for example the two best players in the same group, or pin a player or a whole group. The shuffle fills the remaining places, and pinned players stay put on every re-shuffle.
- Manual swap: tap or drag one player onto another to swap them between groups, or move a player to another group. Uneven sizes produce a warning but are allowed. The preview shows every change, and manual changes go into the audit log.
- Late registrants are never added to a started division automatically; only the admin places them by hand.

### 6.3 Group stage

- Round robin within each group, in Berger table order. Players are numbered by draw or seed position and matches are listed round by round. In a group of four: round 1 is 1–4 and 2–3, round 2 is 4–3 and 1–2, round 3 is 2–4 and 3–1.
- Groups with an odd number of players get a bye each round. Every player plays at most one match per round.
- Match format is set in the tournament setup: best of 3, 5 or 7 sets (each set first to 11, win by 2), chosen separately for the group stage and for each playoff round, with an optional per-division override.
- Standings: 2 points for a win, 1 for a played loss, 0 for a walkover loss (configurable).
- Ranking order: matches won, then set difference (sets won minus sets lost), then point difference, then head-to-head, then admin decision or coin draw. The order is configurable.
- Qualifying players are highlighted, with a visible cut line after the last qualifying place, on the public Groups tab, in TV mode and in the admin preview.

### 6.4 Playoffs

- Qualification: the admin chooses how many advance from each group (default 2) or a total number of qualifiers for the division.
- When groups differ in size, or the numbers do not divide evenly, the last qualifying places are decided by a cross-group ranking. Players who finished in the same position are compared on win percentage, set difference and point difference, ignoring results against the last-placed player in larger groups.
- If players are still level for the final spot, a decider settles it: a single play-in match for two players, a mini round-robin for three or more, or a random draw as the last resort. The admin chooses the method.
- The knockout stage is single elimination. To keep it even, the admin picks byes for the top seeds (default) or a preliminary play-in round between the lowest-ranked qualifiers, so the main bracket is a full power of two. Before confirming, the app shows how many matches each player would play under each option.
- Cross-group seeding keeps players from the same group apart in round one where possible.
- Best of 3, 5 or 7 sets per round (for example best of 5 for the semi-finals and final). Includes a third-place match.

### 6.4a Advancing

When all group matches are complete, or the admin forces completion, the admin previews the generated bracket and confirms.

### 6.5 Edge cases

- Walkover: a player does not show. Recorded as 11–0 per set or as a flagged win (configurable).
- Retirement mid-match: the score so far is kept and the opponent is awarded the match.
- Withdrawal: before groups lock, the player is removed. After that, their remaining matches become walkovers.

## 7. Matches and scoring

Referees score by tapping, never by typing numbers, and every tap is saved and broadcast as an event.

- A match has: stage, group or round, two players, assigned table, referee name, status, sets, winner.
- Status: Scheduled → Called → In play → Completed, plus Walkover, Retired and Cancelled.
- Validation: sets to 11, win by 2, best of 3, 5 or 7 as configured. Impossible scores are rejected.
- Corrections: a referee can edit a completed match until the admin finishes that stage; after that, only the admin. Every change records who, when, the old value and the new value. If a correction changes who advances, the app shows the knock-on effect before confirming.

### 7.1 Tap-to-score flow

In this spec a set is one game to 11 points (called a game in the data model).

- Scoring screen: two large player panels. A tap on a panel adds one point to that player in the current set. There is no number entry anywhere.
- Set completion: as soon as the score is a valid finished set (at least 11 and a lead of 2, for example 11–7, 12–10 or 15–13), the app asks “Finish this set?”. Confirming records the set and opens the next one. Cancelling keeps the set open so a mis-tap can be undone.
- Match completion: when a player has won the sets needed (2 of 3, 3 of 5, 4 of 7), a popup summarises the result in sets and points. Confirming completes the match, frees the table and moves its queue up.
- Undo: a visible Undo button goes back one step at a time. It removes the last point, and after a confirmed set it reopens that set. Undo works back to the start of the match, and every undo goes into the audit log.
- Timing: the server records when each set starts and ends and the total match time. These feed the live timers in TV mode.
- Referee name: each match carries the name the referee typed when starting it.
- Serving: the referee picks the first server when starting the match. The app shows who serves, changes server every 2 points and, from 10–10, every point. The first server alternates each set. Only the first server is stored; the current server is worked out from the score, so undo restores it automatically.
- Timeout: a Timeout button starts a full-screen one-minute countdown on the referee's phone and on that table's TV card. It can be cancelled early. It exists only in the live state.
- Live events: every tap updates the match's live state in Postgres and, in the same transaction, publishes an event on the table's channel with a sequence number. Individual points are not kept as history; finished sets and matches are stored permanently.
- Offline and resume: each tap carries the match id, a sequence number and the device id. The server applies taps strictly in order and answers an out-of-order tap with the current state. A referee device that drops out resumes from the live state in Postgres.
- Cards and warnings are not tracked.

## 8. Tables and scheduling

Each table has its own queue of upcoming matches, dealt automatically from the Berger order and shared across all divisions.

- The admin defines 4–10 tables with a name or number, and can mark a table out of service at any time.
- Match queue: there is no single shared queue; each table has its own. The master order comes from the Berger tables (round 1 of every group first, then round 2, and so on, in Berger order within each round). The app deals that order into the table queues, giving the next match to the table that will be free soonest, as long as both players will be free by then.
- Tables are one shared pool across all divisions. No table belongs to a division; a table freed by a finished group or division takes matches from any division.
- Auto-assign: by default the app keeps each table's queue filled (a queue holds the next few matches, default 3). When a table finishes a match its queue moves up. If the first match in a queue is blocked because a player is busy, the app swaps in a ready match from another table's queue. The admin can switch to tap-to-confirm.
- Rest rule: none. The only constraint is that a player is never in two matches at once.
- Calling players: the assignment shows on the dashboard and, if the player has opened their personal link, as a banner on their phone. An announcer calls players when needed. A no-show timer (default 5 minutes) prompts the referee to record a walkover.
- The admin can move a match to any table's queue, reorder a table's queue, or swap two matches at any time.
- Every queue change is an event on the affected tables' channels.

## 9. Referee experience

Referees sign in with one shared PIN, type their name per match, and score with large buttons.

- The admin sets one shared referee PIN for the tournament and gives it to all referees, and can change it at any time. Changing it signs every referee out.
- A referee opens the site on their phone and enters the PIN. There are no accounts, no name at sign-in and no stored referee records. The session lasts 12 hours. After 5 wrong PIN attempts in 10 minutes, that device is blocked for the rest of the 10 minutes.
- Home screen: the matches that can be scored, with each table's next matches first. The referee picks a match, types their name and taps Start match. The name is attached to that match and shown wherever it appears, including TV mode. The first device to start a match locks it, and the match shows as live.
- Scoring screen with large buttons, undo and a clear Finish match confirmation (section 7.1).
- If a referee's phone dies, another referee opens the match and takes over after a confirmation screen; the takeover is logged.
- After finishing, the app returns to the match list.
- A referee can flag an issue to the admin: injury, dispute or a table problem.

## 10. Admin console

The admin console holds everything needed to set up, run and close the event.

- Tournament setup: name, date, venue, divisions, match format per stage and round, table list, tiebreakers, registration settings.
- Players: list, search, edit, withdraw, merge duplicates, export, and delete a player's data on request.
- Referees: set and change the shared PIN. There are no referee accounts to manage.
- Groups and bracket: generate, preview, lock, override.
- Live control room: table board, queues, issue flags, force actions, lock takeover.
- Results: edit any match, view the audit log, export CSV and PDF, print diplomas.

## 11. Live dashboard

One public website with no login, shown as tabs or as a rotating TV mode, updated live over WebSockets.

- Tables: a card per table with its status (free, in play, out of service), the current match with live sets and points, and the next match in that table's own queue.
- Matches: a filterable live list (now playing, upcoming, finished) with search by player name.
- Groups: standings and fixtures for each group.
- Playoffs: a proper bracket diagram with rounds as columns and connector lines from match to match, one bracket per division. It is never a list of cards. Live results, the match in play highlighted, and a highlighted path to the final.
- Player view: from a personal link, the player's group position, next match and table.

Live updates arrive within about 2 seconds:

- Each table has one channel. A tap sends the new score on it; other changes (match started or finished, queue changed, table out of service) send a refresh signal that makes the screen reload that data.
- A phone subscribes only to the tables it is showing and disconnects when the browser tab is hidden. TV mode and the Groups and Playoffs views subscribe to all tables, so a finished match refreshes the standings and the bracket.
- If the WebSocket drops, the screen polls every 3 seconds until it reconnects.

### 11.1 TV mode

- One card per table: table name, status (free, in play), the players, and the next few games in that table's own queue. There is no combined queue on the TV screen.
- For a live match: sets won by each player, points in the current set, and the score of every finished set.
- Timers: a running timer for the current set, the duration of each finished set, and the total match time, all calculated from server timestamps.
- Groups: standings with the qualifying places highlighted and a visible cut line.
- Playoffs: the bracket diagram, one per division, with matches in play highlighted.
- The screen rotates between the table view, the groups and the playoffs, and shows players' full names.

## 12. Data model

All entities live in Postgres; the live state is one overwritten row per match in play.

| Entity | Fields (outline) |
|---|---|
| Tournament | settings, status, registration key, referee PIN hash and PIN version |
| Division | tournament, rules, group size or group count, qualifiers, bracket mode, stage, start time |
| Player | name, age, sex, status, source (QR or admin), personal token hash |
| Group, GroupMembership | seed, position, pinned |
| Table | label, status, queue, event sequence number |
| Match | stage, round, player A and B, table, referee name, status, bracket links, lock device id, lock expiry |
| Game (set) | match, index, points A, points B, started at, ended at |
| LiveMatchState | match, current set and points, first server, timeout end, last tap sequence number (overwritten on every tap, removed when the match finishes) |
| User | email, password (Better Auth), role (admin now, Organiser later) |
| AuditEntry | who, what, before, after, when |
| RateLimit | key (IP or device), count, window start |

Referees have no records: one shared PIN per tournament, and the name typed at match start is saved on that match.

## 13. Non-functional requirements and privacy

The app must run on ordinary phones over venue Wi-Fi, handle 250 viewers, and treat minors' data with care.

- Works on current iOS Safari and Android Chrome with no install required.
- Tolerates short connectivity loss: referee taps queue on the phone and sync in order, with a conflict warning if the admin edited the same match.
- Supports about 100 registrations within a few minutes and 300+ concurrent viewers. Load test on staging: 250 simulated viewers plus 10 referees tapping.
- Accessibility: large tap targets, high contrast in TV mode.

### Privacy (GDPR)

The venue is in Slovakia and the server is in Ireland; both are in the EU, so GDPR applies. Some players are minors.

- Names are public on the website and TV because players know each other. Sex is visible to the admin only, and age is never shown on public screens.
- Collect only what is needed. The registration form states the purpose, that names and results are kept for the tournament history, and how to ask for deletion.
- Names and results are kept until a player asks for deletion. Age and sex are removed once the event is over and its divisions are final.
- A “delete this player” admin action removes or anonymises everything about that player, including audit log entries and backups taken afterwards.
- Personal-link tokens are stored only as hashes, and pages send Referrer-Policy: no-referrer. Player names and tokens are stripped from error reports.

## 14. Screen inventory

| Area | Screens |
|---|---|
| Player | Register, confirmation and personal link, my matches |
| Referee | Enter PIN, match list, start match with name, scoring, timeout, finish and confirm, take over a locked match, flag issue |
| Admin | Sign in, dashboard, tournament setup, players (incl. delete data), referees and tables, groups preview, bracket preview, match editor, live control room, audit log, exports and diplomas |
| Public | Tables, matches, groups, playoffs, player view, TV mode |

## 15. MVP versus later

The MVP is everything the 29 December event needs; the rest waits until after it.

MVP (working by 27 December):

- QR registration and admin add, with a shared registration pool and suggested division splits
- Divisions (kids, men 18–35, 36–65, 65+, women) that start and finish independently
- Flexible groups (balanced sizes, shuffle, pinning, manual swap) and round-robin standings
- Fair qualification with a tie decider and an even single-elimination bracket
- Tap-to-score referee scoring with undo, automatic set and match prompts, serve indicator and timeout
- Per-table queues with automatic assignment and manual reassignment
- Public dashboard and per-table TV mode with live WebSocket updates
- Slovak language throughout
- Result export, printable diplomas, and deleting a player's data on request

Later:

- Separate Organiser and Admin roles
- Admin diagnostics page (database, event listener, connected screens per table, last tap, last backup)
- A Capacitor app wrapping the same web app
- Moving hosting to Cloudflare Workers (section 17.1)
- Push or SMS notifications
- Double elimination or consolation brackets, doubles, payments
- Multi-tournament history and rankings
- Printable scoresheets

## 16. Language and localisation

The whole product is in Slovak (sk-SK), with every string in translation files so other languages can be added later.

- Every screen is in Slovak: registration form, player page, referee app, admin console, public dashboard and TV mode, plus messages, dates, number formats and exports.
- All text lives in i18next translation files with Slovak as the default language. Slovak plural forms (1 / 2–4 / 5+) are handled by the library.
- Sample and placeholder data use Slovak names, for example Jozef Horváth, Mária Kováčová, Peter Novák, Lucia Szabová, Martin Tóth, Zuzana Balážová, Ján Varga and Katarína Molnárová. Public screens show full names.
- Suggested terms, to be checked by a native speaker: turnaj (tournament), skupina (group), kategória (division), zápas (match), set (set), bod (point), stôl (table), rozhodca (referee), pavúk (bracket), play-off, finále, tabuľka (standings), postupujúci (qualifier), kontumácia (walkover), späť (undo).
- Slovak diacritics must display correctly in every font used. Names sort with Slovak collation (Intl.Collator('sk') in the app, ICU collation in Postgres), and search ignores diacritics through the unaccent extension, so “Kovac” finds “Kováč”.

## 17. Technical decisions

Self-hosted TypeScript on Postgres, designed so it can move to Cloudflare Workers later without a rewrite.

### 17.1 Hosting and deployment

| Topic | Decision |
|---|---|
| Hosting | Self-hosted on the DkIT XCP-ng cluster (managed in XOA), in Docker Compose. VM-level HA restarts the VM on another host if one fails |
| Exposure | Cloudflare Tunnel (cloudflared, two replicas), Cloudflare proxy, Turnstile on the registration form, edge caching of static files. No inbound ports open at DkIT |
| Domain | A subdomain of a domain we own. Its DNS moves from Websupport to Cloudflare (free plan); MX, SPF and DKIM records are copied and set to DNS only |
| Environments | Staging and production, each its own Compose stack on its own VM |
| Deploy | GitHub Actions builds the image and pushes it to GHCR; deploy by changing the image tag in Compose or Arcane. CI has no access to DkIT |
| Freeze and rollback | Code freeze 27 December, rehearsal 28 December. Rollback = redeploy the previous image tag. No database migrations after the freeze |
| Later target | Cloudflare Workers: SPA on static hosting, Hono routes as a Worker, one Durable Object per table, Postgres reached through Hyperdrive |

### 17.2 Application structure

| Topic | Decision |
|---|---|
| Repository | pnpm monorepo: apps/web (SPA), apps/server (Hono API, WebSockets, serves the built SPA), packages/rules |
| Frontend | React single-page app built with Vite, TanStack Router (typed query parameters) and TanStack Query |
| Backend | Hono on Node. Every data change is an HTTP endpoint validated with zod, called through Hono's typed RPC client |
| Rules | packages/rules holds pure functions only: scoring, serve, Berger tables, groups, ranking, brackets, dealing matches into table queues. Shared by phone and server and unit-tested from the spec's examples |
| UI | Tailwind + shadcn/ui; dark orange theme tokens in one file; a TV type scale |
| Translations | i18next + react-i18next, Slovak default |

### 17.3 Realtime and live state

| Topic | Decision |
|---|---|
| Source of truth | Postgres. Every tap updates the match's live state row |
| Events | In the same transaction, NOTIFY on the table's channel with a per-table sequence number. The event goes out only if the write commits |
| Delivery | The server listens and pushes events over WebSockets. Score events carry the score; other events tell screens to refresh that data |
| Subscriptions | One channel per table. Phones subscribe to what is on screen and disconnect when hidden; TV subscribes to all tables |
| Fallback | Polling every 3 seconds while the WebSocket is down |
| Lock | Locking device and expiry on the match, set in one atomic update. Expires after 2 minutes idle; immediate takeover with confirmation, logged |
| Timers | Server timestamps on each set; screens calculate elapsed time from them |
| Offline | Taps carry match id, sequence number and device id, applied strictly in order |
| Scaling | The app server keeps no state of its own, so a second instance can run behind the tunnel when needed |

### 17.4 Database

| Topic | Decision |
|---|---|
| Engine | PostgreSQL in the same Compose stack, with a named volume |
| ORM and migrations | Drizzle. SQL migrations kept in the repo, applied by a one-off migrate container before the app starts |
| Connections | Standard pg connection pool |
| Slovak text | ICU collation and the unaccent extension |
| Seed data | One Slovak sample-data script for development, tests and the rehearsal |
| Backups | pg_dump every 15 minutes on event day to another host on the cluster; restore tested at the rehearsal |
| Redis | Not used |

### 17.5 Authentication and sessions

| Topic | Decision |
|---|---|
| Admin sign-in | Better Auth with email and password, verification and password reset; sessions in Postgres; two admin accounts |
| Email | SMTP through a mailbox on our domain |
| Referee session | Signed cookie, 12 hours, carrying the PIN version so a PIN change signs everyone out |
| PIN rate limit | 5 wrong attempts per device per 10 minutes, counted in Postgres |
| Personal links | 128-bit random token in the query string; only its hash is stored |
| Registration window | Key in the QR code's query string, invalid once the window closes |

### 17.6 Reliability and monitoring

| Topic | Decision |
|---|---|
| Errors | Sentry cloud free tier on the SPA and the server, with personal data stripped |
| Uptime | External monitor outside DkIT (for example UptimeRobot), alerting a phone; checks the public address and /health |
| Rate limiting | Cloudflare at the edge, plus per-IP and per-device limits in the app |
| Diagnostics page | Later (section 15) |
| Paper fallback | Printed group sheets at the venue in case the venue network fails |

### 17.7 Repository, CI and Claude Code

| Topic | Decision |
|---|---|
| Files for Claude Code | CLAUDE.md, domain rules, screens, data model, API, live-events design, Slovak glossary, prioritised task list, docs/decisions.md |
| Branching | main plus short-lived branches |
| CI on every pull request | Lint, type check, unit tests, build |
| Secrets | A .env file on each VM outside the repo, readable only by the deploy user; GitHub Actions secrets for CI only |
| Definition of done | Tests pass, every string comes from the Slovak translation files, checked at phone and TV size in Playwright's WebKit browser. A real iPhone run of the referee flow at the rehearsal |

### 17.8 Alternatives considered

| Option | Why not |
|---|---|
| Vercel + Supabase | Monthly cost and realtime connection quotas (500 on Supabase Pro) for a one-day event |
| Cloudflare Workers now | Next-generation tooling still settling; kept as the later target |
| Next.js | Heavy for an app with no search-engine needs; harder to move to Workers or wrap with Capacitor |
| Laravel | Rules would exist twice (PHP and JavaScript), and PHP cannot move to Workers |
| Flutter | Large web runtime is slow to load after a QR scan, and mobile would need a second UI |
| Redis | Not needed at 1–3 events per second; writes and events could drift apart |
| MySQL, SQLite, MongoDB | No built-in transactional pub/sub; SQLite allows only one instance; MongoDB fits relational data badly |

## 18. Open questions

- Is “kids” everyone under 18, and are women split by age?
- Do we need parental consent or a minimum age on the QR form?
- Should players be able to edit or withdraw their own registration after submitting?
- How should the diplomas look (layout, text, paper size), and who gets one (the top three per division)?
- When a called player does not show, does the match go back into the queue behind the next one, or straight to a walkover after the no-show timer?
- Should the registration form offer an English switch for visitors who do not read Slovak?
- Branding: app name and logo. Colours follow a dark and warm orange palette inspired by WTT, without the WTT name or logo; exact hex values still to be chosen.
- Is age removed after the event, or kept with the results?
- Does DkIT's IT policy allow hosting this event's personal data, including minors', on its cluster?
- Which subdomain, and who holds the two admin accounts?
- Who lends an iPhone for the 28 December rehearsal?
