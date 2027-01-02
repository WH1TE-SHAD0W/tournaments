# Architecture

How the code is laid out and how a request travels, **as built on `main`** (checked against the code on
18 December 2026, #684). Decisions: ADRs 0005–0011, 0016, 0026 and 0027. Behaviour: `docs/specs/`. The database is described
in [data-model.md](data-model.md). The PR that changes it keeps this page true.

## The pieces

```
 Phone / TV browser ──HTTPS + WSS──▶ Cloudflare (proxy, edge cache, Turnstile)
                                         │  Cloudflare Tunnel, no inbound ports
                                         ▼
                              apps/server  (Hono on Node, one process, no state of its own)
                              ├─ serves the built SPA (apps/web/dist)
                              ├─ /api/*   typed RPC endpoints, zod-validated
                              ├─ /ws      WebSocket hub: per-table subscriptions (modules/live/hub.ts)
                              ├─ /health  readiness, reports the LISTEN connection (PLT-005)
                              └─ one LISTEN connection ◀── NOTIFY ──┐   (modules/live/listener.ts)
                                         │ one pg pool               │
                                         ▼                           │
                              PostgreSQL ────────────────────────────┘
                              live state + NOTIFY in one transaction
```

Every screen is the React SPA in `apps/web`. The rules both sides need live in `packages/rules`
(`@tournaments/rules`) and are imported by both.

Start-up (`apps/server/src/index.ts`): check the environment (`lib/env.ts`), open one pg pool, create the
admin accounts named in the environment that do not exist yet (`modules/auth/seed.ts`; under ADR 0016
these become the platform admins, and organisers sign up beside them), start the
dedicated LISTEN connection, build the app (`app.ts`), listen on `PORT`, and attach the WebSocket hub to
the HTTP server's `upgrade` event. On `SIGTERM`/`SIGINT` the hub closes every socket with 1012, then the
listener stops and the server closes.

## Repository layout

```
apps/
  server/
    src/
      index.ts                 start-up and shutdown (above)
      app.ts                   Hono app: request log, security headers, /api routers, /ws guard, /health,
                               static SPA with index.html fallback, error handlers
      rpc.ts                   exports `AppType`, the route types the web app's RPC client uses (PLT-001 AC5)
      lib/                     db (pg pool, Drizzle), env, errors, logger, redact, security-headers,
                               static-cache, cookies, admin-middleware, events (emit: sequence + NOTIFY),
                               validator, search (unaccent), device-limit, mailer, match-sets, prod-guard
      db/schema.ts             re-exports every module's schema (one view for Drizzle and drizzle-kit)
      db/migrate*.ts           runs the SQL migrations
      modules/<module>/        routes.ts · service.ts · schema.ts · validation.ts (ADR 0011), plus helpers
      scripts/auto-play.ts     plays matches on a dev database (`pnpm auto-play`)
    migrations/                generated SQL 0000–0016 and meta/ (ADR 0010); never edit an applied one
  web/
    src/
      main.tsx, router.ts      app entry and TanStack Router (file routes in routes/, routeTree.gen.ts)
      routes/                  index.tsx (/), turnaje.tsx, admin.*, admin_.* (sign-in, password reset,
                               e-mail verification), and one tournament's site under t.$tournamentId.*:
                               _public.* (tables, matches, groups, playoffs, player-view), tv, referee.*,
                               register.*, player (DSH-001, DSH-010)
      features/<feature>/      admin, audit, control-room, dashboard, divisions, exports, groups, player,
                               players, accounts, playoffs, referee, registration, setup, start, system, tournament-site
                               (the not-found screen and the gate that asks whether the tournament exists), tv
      lib/                     rpc.ts and api.ts (RPC client), live/ (WebSocket client, polling fallback,
                               query keys), tournament-path (scopes every API call to the page's /t/<id>/),
                               device, personal-link, public-config, sentry, sort, format, i18n
      locales/sk/              i18next translation files, one per screen area (ADR 0008)
      components/ui/           shadcn/ui components, as the v0 designs use them
      styles/theme.css         every colour as a CSS variable, dark and light, and the type scale, from
                               design/designer-v2/STYLE.md in Choppa's colours (PLT-012, ADR 0028)
      assets/fonts/            self-hosted fonts: Archivo (the app's text), Barlow Condensed (the TV's projector mode)
packages/
  rules/src/                   pure functions (RUL-*): scoring, matchState, fixtures, groups, standings,
                               qualifiers, tie deciders, brackets, final placings, table allocation, rng
design/v0/                     the owner's v0 exports, read-only (ADRs 0012, 0015)
e2e/                           Playwright, WebKit, phone 390×844 and TV 1920×1080
compose/                       Compose files (dev, staging, production fallback), init.sql, deploy, backup and env scripts;
                               cluster/ the production cluster (PLT-015), ansible/ the playbooks
Dockerfile                     the one image: the server, the built SPA and the migrations
                               (`node apps/server/dist/db/migrate.js` applies them before start, PLT-008)
```

## Server modules (`apps/server/src/modules/`)

A module uses another only through that module's `service.ts`. `_template/` is the empty pattern a new
module copies.

| Module | What it holds | Mounted at |
|---|---|---|
| `auth` | Better Auth (admin e-mail and password), its four tables, the admin seed and CLI, the `/api/auth` gate (ADM-001) | `/api/auth` |
| `tournament` | the one tournament: name, date, venue, settings, registration window and key, referee PIN, start and complete (ADM-002, ADM-004 for the PIN) | `/api/admin/tournament`; per tournament `/api/admin/t/<id>/tournament` (#1029) |
| `registration` | players: public sign-up, admin add, edit, withdraw, accept, duplicates and merge, CSV import, delete a player's data (REG-*, PRV-004) | `/api/register`, `/api/admin/players`; per tournament `/api/public/t/<id>/register`, `/api/admin/t/<id>/players` (ADM-011) |
| `divisions` | divisions, merge and move, groups, draw, pins, swaps, lock, fixtures, start, stage (DIV-*) | `/api/admin/divisions`; per tournament `/api/admin/t/<id>/divisions` (ADM-011) |
| `tables` | tables, per-table queues, dealing, tap-to-confirm moves, the control-room board (TAB-*) | `/api/admin/tables` |
| `buffet` | the buffet PIN session (sign-in with the PIN and a typed name, one PIN role per browser) and the `refreshments` table (BUF-*) | `/api/buffet/t/<id>` (BUF-002) |
| `sponsors` | the tournament's sponsors and their logos in the file store (SPN-001 to SPN-005) | `/api/admin/t/<id>/sponsors` (SPN-002), `/api/public/t/<id>/sponsors` (SPN-004) |
| `scoring` | referee PIN session, match list, start (lock), tap, confirm set, finish, undo, timeout, walkover, retire, correction, takeover, admin edit; the match, set and live-state tables (SCO-*) | `/api/referee`, `/api/admin/matches`; per tournament `/api/referee/t/<id>` (SCO-001 item 6, #1029) |
| `detection` | looking players up in the public SSTZ register: the search cache, the queue and its one worker for all servers (an advisory lock and `LISTEN detection_queue` on a connection of its own), the adapter for the register and a fake one (DET-*) | `/api/admin/t/<id>/detections` (DET-006, DET-011) |
| `issue-flags` | problems a referee raises and the admin resolves (SCO-010, TAB-006) | `/api/referee/matches/:id/flag`, `/api/admin/flags` |
| `playoffs` | qualifiers, tie deciders and draws, unplayed group matches, bracket preview and confirm, placings, complete (BRK-*) | `/api/admin/playoffs` |
| `live` | the LISTEN connection, the WebSocket hub, table snapshots for the public reads (LIV-*) | `/ws` |
| `public` | public reads: tournament, tables, standings, matches, bracket, the player's own page (PLT-002, DSH-*) | `/api/public`, `/api/player` |
| `config` | the three public settings the browser needs at start (PLT-002 item 3) | `/api/config` |
| `audit` | audit entries: write helper and the admin list (ADM-005) | `/api/admin/audit` |
| `admin` | the all-matches CSV export (ADM-007) | `/api/admin/export/matches.csv` |
| `exports` | per-division placings CSV, results PDF, diplomas PDF (ADM-007, ADM-008); diploma templates (ADM-015 to ADM-017) | `/api/admin/export/divisions/…`, `/api/admin/t/:tournamentId/diploma-template` |
| `idempotency` | stored replies per request id, the middleware every mutation uses (PLT-001 AC2); a route that writes stores its reply in its own transaction (`checkAndStore`, or `answerInTransaction` for the create routes, #758, and the playoffs draws, tie decider and bracket confirmation, #1193), so the change and its answer commit together | (middleware) |
| `rate-limit` | Postgres counters and the rate-limit middleware (PLT-004) | (middleware) |
| `health` | `/health`: database and LISTEN connection (PLT-005) | `/health` |

## Who may call what

| Caller | How it is checked (code) |
|---|---|
| Public | nothing; public fields only, each answer checked against its public zod schema and sent `no-store` (`modules/public/respond.ts`); only the sponsors list and logos may be cached, and a logo is an image without a schema (SPN-004, SPN-005). No limit in the app on the public reads (see *Rate limits as built*). |
| Organiser sign-up | `POST /api/auth/sign-up/email`: per-address limit in Postgres (`SIGNUP_RATE_LIMIT`, default 10 per hour, refused attempts count), zod-checked body (email, password 12–128, name, optional on-site `callbackURL`), always `{ status: true }` so it never says whether the email has an account (ADM-009, PLT-004 item 4) |
| Registrant | no key (REG-001, #1226): the window must be open (a marker is stored in `registration_key_hash`); an old `?t=` is ignored; Turnstile; per-address limit (`REGISTRATION_RATE_LIMIT`, default 600 per 10 minutes) |
| Player | `token` (personal link), compared with its hash; `no-store`; not rate-limited |
| Referee | signed `referee_session` cookie (HMAC) naming its tournament, whose PIN version equals that tournament's (`modules/scoring/auth.ts`); a stale cookie is cleared and answered `401`. Each tournament has its own PIN and version: under `/api/referee/t/:tournamentId/…` the PIN, the cookie and the match list are that tournament's, a cookie of another tournament and a match of another tournament are `401` (the cookie is kept), an unknown tournament `404` (SCO-001 item 6, #1029). A cookie from before #1029 (no tournament) counts for the current tournament only |
| Buffet | signed `buffet_session` cookie (HMAC with a key derived from `REFEREE_COOKIE_SECRET`) naming its tournament, the typed name and the tournament's buffet PIN version (`modules/buffet/service.ts`); another tournament's cookie is `401` and kept, an old version or a forged one is `401` and cleared. Signing in as buffet clears the referee cookie and the other way round (BUF-011) |
| Admin | Better Auth session, any role, else `401` (`createConsoleSessionMiddleware` in `lib/admin-middleware.ts`, one middleware for all of `/api/admin/*`). Roles `organiser` and `platform_admin`; approval `pending`, `approved` or `rejected` (ADR 0016). `/api/admin/accounts` (pending list, approve, reject) and `/api/admin/system` (the database copy and its import, `modules/database/`, ADM-023) are platform admins only, else `403`. A route about one tournament goes through `requireTournamentAccess` (`lib/tournament-access.ts`): the owner and any platform admin pass, another organiser gets `403 FORBIDDEN` and an unknown id `404` (owner's answer of 2026-12-18, ADR 0016 amendment); creating a tournament goes through `requireApprovedAccount` (`403 ACCOUNT_PENDING` / `ACCOUNT_REJECTED`). `/api/admin/tournaments` (`modules/tournaments/`) lists (own, or all with the owner's email for a platform admin), creates, archives, unarchives (platform admins only, `403`) and deletes tournaments (ADM-011, ADM-012). `/api/admin/t/:tournamentId/…` (`modules/tournament/scoped-routes.ts`, behind `requireTournamentAccess`) holds the console routes about one tournament: `tables`, `flags`, `playoffs`, `audit`, `export` and `matches` (#1028), and `tournament` (details, settings, registration window, referee PIN, start and complete; #1029); there a table, match, division or flag of another tournament is `404` (`requireInTournament` in `lib/tournament-scope.ts`), and the audit log reads that tournament's entries only. The old routes without a tournament id still act on one fixed tournament, platform admins only (`401`), until the screens move (#1030, #1033) |

Every mutation below carries a request id in `x-request-id` (PLT-001 AC2), except the PIN sign-in and
sign-out, the import preview (it changes nothing) and the `/api/auth` routes; a match mutation also carries the match `version` (PLT-001 AC3).
Every response sends `Referrer-Policy: no-referrer` (`lib/security-headers.ts`). An unknown `/api/*` path
answers `404 NOT_FOUND`; a plain (non-upgrade) request to `/ws` answers `400`.

### Public (no sign-in)

| Route | What it answers |
|---|---|
| `GET /health` | `200 {"status":"ok"}` when Postgres answers, every migration is applied and the LISTEN connection is up, else `503` (PLT-005) |
| `GET /ws` (upgrade) | the WebSocket hub, read-only, `Origin` checked against `APP_ORIGIN` (LIV-004; below) |
| `GET /api/config` | the Turnstile site key, the browser's Sentry address and the running version, nothing else (PLT-002 item 3) |
| `GET /api/public/tournament` | the tournament summary |
| `GET /api/public/tournaments` | `/turnaje`: id, name, venue and date of every tournament that is not archived, newest first (DSH-009, PRV-001 item 4) |
| `GET /api/public/tournaments/:tournamentId` | one tournament's id, name, venue and date, archived ones included; `404 NOT_FOUND` for an unknown or deleted id (DSH-010) |
| `GET /api/public/t/:tournamentId/tournament`, `/tables`, `/tables/:id`, `/standings`, `/matches`, `/bracket` | the same reads for one tournament only (DSH-001 items 5 and 6, #1028); `404 NOT_FOUND` for an unknown id, and for a table of another tournament |
| `GET /api/public/t/:tournamentId/progress` | counts only: present and playing players, played and total matches, and whether playoff matches are still to come; `404 NOT_FOUND` for an unknown id (DSH-016 item 2, PRV-001 item 7) |
| `GET /api/public/t/:tournamentId/sponsors` | the tournament's sponsors, sorted by category and then in the organiser's order; may be cached for 60 s (SPN-004) |
| `GET /api/public/t/:tournamentId/sponsors/:sponsorId/logo?v=` | the logo's bytes from the file store, through a 32 MB memory cache per server; cached for a year with the current `v`, else 60 s; `404` without a logo, `503` when the store fails (SPN-005) |
| `GET /api/public/tables` | every table with its live state and sequence number |
| `GET /api/public/tables/:id` | one table's snapshot with its sequence number (LIV-005) |
| `GET /api/public/standings` | group standings, and places 1 to 3 of completed divisions (query: division) |
| `GET /api/public/matches` | matches and results (query filters) |
| `GET /api/public/bracket?divisionId=` | one division's bracket (DSH-005) |
| `GET /api/player?token=` | the player's own page by personal link (REG-003 items 3–4, DSH-006), with the time of their latest serving, which no other public answer holds (`latestServingAt`, SPN-009) |
| `GET /api/register` | whether the window is open (`open`) and which contact fields the form shows (`fields`) (REG-001, REG-002); `?t=` is ignored |
| `POST /api/register` | register (body includes `t` and the Turnstile token; `showName: false` with a `nickname` hides the real name, REG-008, and the answer then names the player by the nickname); rate-limited per address (REG-002, PLT-004) |
| `GET /api/public/t/:tournamentId/player?token=` | the same page, but only for a token of that tournament; any other is `404` (REG-003 item 5) |
| `GET`, `POST /api/public/t/:tournamentId/register` | the same as `/api/register`, for that tournament's window and key only; another tournament's key is a wrong key (`403`) and an unknown tournament `404` (REG-001 item 5) |

### Admin sign-in (`/api/auth/*`, ADM-001)

Only these pass; any other method or path answers `404`: `POST /sign-in/email`, `POST /sign-out`,
`GET /get-session`, `POST /request-password-reset`, `GET /reset-password/:token`, `POST /reset-password`,
`POST /send-verification-email`, `GET /verify-email`. A `POST` must be JSON (`415` otherwise) and, when it
sends an `Origin`, that origin must equal `APP_ORIGIN` (`403`). Wrong passwords are counted per browser
(10 in 5 minutes), reset and verification mails per account and hour. Answers are `no-store`.

### Buffet (`/api/buffet/t/:tournamentId`)

Only per tournament (BUF-002 item 6); an unknown tournament is `404`.

| Route | Cookie needed | What it does |
|---|---|---|
| `POST /signin` | no | buffet PIN plus a typed name (1 to 60 characters): counted per device in Postgres apart from the referee's, sets `buffet_session` (12 hours) and clears a referee session (BUF-002, BUF-011) |
| `POST /signout` | no | clears the cookie |
| `GET /session` | yes | the tournament and the typed name |
| `GET /players?q=` | yes | every listed player of the tournament: id, full name, nickname (null when none, REG-008), received flag, the latest time and every serving's time (`receivedTimes`, oldest first) only, Slovak order; `q` matches the full name or the nickname, ignoring diacritics (BUF-004) |
| `GET /players/:playerId` | yes | one player of this tournament, the same fields; another tournament's or an unknown id is `404` (BUF-007) |
| `POST /players/:playerId` | yes | adds a serving with the time now; no limit, never `409` (request id, idempotent: a repeat answers the first result), audited (BUF-005) |
| `DELETE /players/:playerId` | yes | removes only the latest serving (`404` with none; request id, idempotent), audited with the time it had been received (BUF-006) |

### Referee (`/api/referee`)

Every route below also exists under `/api/referee/t/:tournamentId` for one tournament (SCO-001 item 6, #1029): its
PIN, a cookie naming it, its matches only; the routes without the id act on the current tournament.

| Route | Cookie needed | What it does |
|---|---|---|
| `POST /signin` | no | PIN sign-in: counted per device and address, slowed down on failure, sets the cookie (SCO-001) |
| `POST /signout` | no | clears the cookie |
| `GET /session` | yes | the current referee session |
| `GET /matches` | yes | the matches a referee may pick, with this device's locks (header `x-device-id`) (SCO-002) |
| `POST /matches/:id/start` | yes | take the lock, type the name, create the live row (SCO-003, SCO-004) |
| `POST /matches/:id/tap` | yes | one point (SCO-005, LIV-003; below) |
| `POST /matches/:id/confirm-set` | yes | store a finished set (SCO-006) |
| `POST /matches/:id/finish` | yes | finish the match (SCO-007) |
| `POST /matches/:id/undo` | yes | undo the last point (SCO-008) |
| `POST /matches/:id/timeout/start`, `…/cancel` | yes | timeout (SCO-009) |
| `POST /matches/:id/walkover` | yes | walkover, also after the no-show timer (SCO-010 item 1, SCO-011) |
| `POST /matches/:id/retire` | yes | retirement (SCO-010 item 2) |
| `POST /matches/:id/correct` | yes | correct a finished set or match; `confirm` when it changes who advances (SCO-012) |
| `POST /matches/:id/correct/preview` | yes | what a correction would change (standings, qualifiers, bracket); writes nothing (SCO-012 item 3) |
| `POST /matches/:id/takeover` | yes | take a match over from another phone (SCO-004) |
| `POST /matches/:id/flag` | yes | raise an issue flag (SCO-010 item 3) |

### Admin (`/api/admin`, Better Auth role `admin`)

| Route | What it does |
|---|---|
| `GET /tournament`, `PATCH /tournament` | read and change the tournament: details, settings, open or close registration (the key is shown once), set the referee PIN (ADM-002, REG-001, ADM-004) |
| `GET /tournament/pin` | the current referee PIN from its encrypted copy, `Cache-Control: no-store`, audited without the PIN; `404 PIN_NOT_SET`, `409 PIN_COPY_UNAVAILABLE` (ADM-004 items 5 to 9) |
| `GET /tournament/buffet-pin` | the current buffet PIN, as `GET /tournament/pin` (BUF-001 item 2); `PATCH /tournament` takes `buffetPin` too (BUF-001 items 1, 3 to 5) |
| `POST /tournament/start`, `POST /tournament/complete` | tournament lifecycle (ADM-002) |
| `GET /players`, `POST /players`, `PATCH /players/:id` | list, add, edit players (ADM-003, REG-007); the first answer to an add holds the player's personal link |
| `GET /players/:id/personal-link` | "Odkaz a QR": the player's current link from its encrypted copy, `Cache-Control: no-store`, audited without the link; `409 LINK_COPY_UNAVAILABLE` (REG-007 items 13 to 15) |
| `POST /players/:id/personal-link` | "Nový odkaz": a new personal link, in the first answer only (the `GET` shows it again); the old one stops working (REG-007 items 9 to 11, PRV-005 item 10) |
| `GET /players/duplicates`, `POST /players/merge` | possible duplicates and merge (REG-004) |
| `POST /players/:id/withdraw`, `POST /players/:id/accept` | withdraw (DIV-009); accept a pending or waiting player (REG-005) |
| `POST /players/import/preview`, `POST /players/import/execute` | CSV import: a preview that changes nothing, then the import (REG-007) |
| `POST /players/:id/delete` | delete a player's data (PRV-004) |
| `GET /players/event-data`, `POST /players/event-data/remove` | after the event: whether removing every player's age, sex, phone and e-mail is offered, and the removal itself (PRV-003) |
| `GET /divisions`, `POST /divisions`, `PATCH /divisions/:id`, `DELETE /divisions/:id` | divisions and their rules (DIV-001, DIV-005) |
| `POST /divisions/merge`, `POST /divisions/move-players`, `POST /divisions/split` | reshape divisions (DIV-003) |
| `GET /divisions/:id/groups`, `GET /divisions/:id/group-sizes` | groups board and sizes (DIV-005, DIV-007) |
| `POST /divisions/:id/draw`, `…/place-player`, `…/pin-player`, `…/pin-group` | draw and pins (DIV-006) |
| `POST /divisions/swap`, `POST /divisions/move` | swap or move players between groups (DIV-007) |
| `POST /divisions/:id/lock` | lock groups and create the round-robin fixtures (DIV-008) |
| `POST /divisions/:id/start`, `PATCH /divisions/:id/stage` | start a division, optionally with ordered `seedPlayerIds` (DIV-011); move its stage (DIV-004) |
| `GET /tables`, `POST /tables`, `PATCH /tables/:id`, `DELETE /tables/:id` | tables (TAB-001) |
| `GET /tables/board` | the control-room board (TAB-006) |
| `GET /tables/pending-moves`, `POST /tables/pending-moves/confirm` | tap-to-confirm queue moves (TAB-003 item 4) |
| `POST /tables/queue-changes` | move, reorder or swap queued matches (TAB-004) |
| `POST /tables/group-moves` | move a whole group to another table (TAB-007) |
| `POST /matches/:id/takeover` | admin takeover of a match (SCO-004 AC3) |
| `GET /play/matches`, `GET /play/standings`, `GET /play/bracket` | the public answers of the same name with each player's real name and `nickname` (null when none) in place of the public name, for the console's groups, bracket, pending-move and audit screens (REG-008 item 6, #1412); no name search |
| `GET /matches/:id` | one match for the admin's editor: version, status, players, winner side, sets (ADM-006, #427) |
| `POST /matches/:id/edit` | set any match's result: sets, status, winner; `confirm` when it changes who advances; a new bracket winner resets the later matches (BRK-005 item 3, audit `playoffs.reset`); versioned and audited (ADM-006 items 1 to 3) |
| `POST /matches/:id/edit/preview` | what an edit would change (standings, qualifiers, bracket); writes nothing (ADM-006 item 2) |
| `GET /flags`, `POST /flags/:id/resolve` | open issue flags and resolving one (TAB-006 item 2) |
| `GET /playoffs/:divisionId/qualifiers`, `PUT …/qualifiers-rule` | qualifiers and how many advance (BRK-002) |
| `POST /playoffs/:divisionId/seed-draw`, `POST …/tie-decider` | draws and tie deciders (RUL-010, BRK-003); `groupId` in the decider's body names a tie inside that group (RUL-010 item 5) |
| `GET /playoffs/:divisionId/group-stage`, `GET …/unplayed-matches` | is the group stage finished; its unplayed matches (BRK-001) |
| `POST /playoffs/:divisionId/unplayed-matches/:matchId/walkover`, `…/cancel` | close an unplayed group match (BRK-001 item 2) |
| `GET /playoffs/:divisionId/bracket-preview`, `POST …/bracket` | preview and confirm the bracket (BRK-001, BRK-004) |
| `GET /playoffs/:divisionId/placings`, `POST …/complete` | placings 1–4; complete the division (BRK-006) |
| `GET /audit` | the audit log, filtered (ADM-005) |
| `GET /export/matches.csv` | all matches as CSV (ADM-007) |
| `GET /export/divisions/:divisionId/placings.csv`, `…/results.pdf`, `…/diplomas.pdf` | division exports and diplomas (ADM-007, ADM-008); the diplomas on the uploaded template when there is one (ADM-016) |
| `GET /diploma-template`, `POST …/check`, `POST …/preview`, `PUT /diploma-template`, `GET …/preview.pdf`, `DELETE /diploma-template` | the tournament's diploma template: read; check and analyse the three files (multipart `place1` to `place3`, Gemini once per file) into a signed draft; preview the draft with a sample name; save it; preview the saved one; delete it and its files (ADM-015, ADM-017) |
| `GET /sponsors`, `POST /sponsors`, `PUT …/:sponsorId`, `DELETE …/:sponsorId`, `PUT …/order` | the sponsors in the organiser's order: read, add at the end (at most 24), replace the fields, delete with the logo, reorder with all the ids (SPN-002) |
| `PUT /sponsors/:sponsorId/logo`, `DELETE …/logo` | upload (multipart `logo`; PNG, JPEG or WebP up to 2 MB, cleaned and scaled down) or remove a sponsor's logo; the answer holds the logo's version, never its storage key (SPN-003) |

A new public route needs a spec requirement that asks for it.

**Rate limits as built** (all counters in the `rate_limits` table): `POST /api/register` per address; the
PIN sign-in per device and per address; `/api/auth` wrong passwords per browser and mails per account; the
WebSocket hub's message and subscription caps per socket. The public `GET` routes and `/api/player` have no
limit in the app; the edge rule in front of `/register` and `/api` (PLT-004 item 3) is Cloudflare configuration,
not in this repository (#94).

## A tap, end to end (LIV-001 to LIV-004)
1. **Phone.** The scoring screen (`apps/web/src/features/referee/`) gives each tap the next sequence
   number and its own request id, and keeps waiting taps in local storage per match and device
   (`tap-store.ts`, SCO-013). One tap is in flight at a time, in order (`tap-queue.ts`, LIV-003 AC2); a
   lost answer is sent again with the same request id and `seq`.
2. **Request.** `POST /api/referee/matches/:id/tap`, header `x-request-id`, body
   `{ version, seq, player: "A" | "B", deviceId }` (`modules/scoring/tap.ts`).
3. **Checks.** The referee cookie and its PIN version; the idempotency middleware (a repeated request id
   gets the stored reply and nothing runs again); the body's zod schema.
4. **One transaction** (`applyTap`): lock the match row and its live row (`FOR UPDATE`); check, each a
   `409` with the current state, that the match is `in_play`, this device holds the lock, `version` is the
   match's, and `seq` is `last_tap_seq + 1`; compute the point with `addPoint` from `packages/rules`;
   update `live_match_states` (points, `last_tap_seq`, undo history) and renew `matches.lock_expiry` (a tap
   does not raise `version`); `events.emit` (`lib/events.ts`) raises `tables.event_seq` for the match's
   table and runs `pg_notify('table_<id>', <score event>)`; store the reply under the request id. No audit
   entry and no point history (LIV-001 AC3).
5. **Commit.** Postgres delivers the notification only on commit; a rollback drops the sequence and the
   event together.
6. **Fan-out.** Each server instance's LISTEN connection (`modules/live/listener.ts`) listens on the
   channels of the tables its WebSocket clients follow; the hub (`modules/live/hub.ts`) sends
   `{ type: "event", event }` to every socket subscribed to that table.
7. **Screens.** The browser's live client (`apps/web/src/lib/live/client.ts`) writes the event into the
   TanStack Query cache; the TV (`/t/<id>/tv`) and the public tables screens redraw. An event not newer than the
   loaded state is dropped; a gap in `seq` reloads the table from `GET /api/public/tables/:id`; when the
   socket is down, the screens poll (LIV-006).

The phone's reply holds only what it needs to redraw (`seq`, `version`, set, points, sets, server and
whether the set or match is finished), never names or the device id.

## WebSocket hub (LIV-004, #255)
`GET /ws` (public, read-only, Origin checked against `APP_ORIGIN`) takes JSON messages
`{action:"subscribe"|"unsubscribe", table}` and pushes `{type:"event", event}` for every event of a
subscribed table in order, plus `{type:"subscribed"|"unsubscribed"}` acknowledgements and
`{type:"error", code}` (`BAD_MESSAGE`, `MESSAGE_TOO_LARGE`, `UNKNOWN_ACTION`, `INVALID_TABLE`,
`TOO_MANY_SUBSCRIPTIONS`, `RATE_LIMITED`, `UNAVAILABLE`; error frames name the `table` when the id was read and well formed (`INVALID_TABLE`, `UNAVAILABLE`,
`TOO_MANY_SUBSCRIPTIONS`, and a `RATE_LIMITED` from the queue); errors raised before the id is read name no table
(`BAD_MESSAGE`, `UNKNOWN_ACTION`, `MESSAGE_TOO_LARGE`, a `RATE_LIMITED` from the message window). A malformed
id is a bad message: `INVALID_TABLE` with no `table`, counted towards the 1008 close.)
`subscribed` comes only once the table's channel is listened on, so a client loads its data after it.
`INVALID_TABLE` is given only after a table read that started after the request succeeded; while that read is
throttled (at most one per 2 s) or failed, the answer is `UNAVAILABLE` and the client retries.
Up to 60 messages (subscribe and unsubscribe alike) may queue on one socket; more are refused with `RATE_LIMITED`.
When a table is deleted, its followers get `{type:"unsubscribed", table}` and stop following it.
After the server's LISTEN connection was lost and came back, and after the first database connection of a
starting server, it sends `{type:"resync"}`: the client reloads the data of the tables it shows (LIV-005) and keeps
its subscriptions. Close 1012 means the server restarts (reconnect and resubscribe); a client that was too slow is
cut off and sees 1006, which is treated like 1012; 1008 means too many bad messages (wait minutes). Limits and the
full protocol are in `modules/live/hub.ts`. Per tournament (LIV-004 item 4, #1028): a screen opens `/ws?tournament=<id>`;
that socket gets `INVALID_TABLE` for a table of another tournament and only events whose `tournament` is that id (a
malformed id is refused at the handshake, `400`). A socket opened without it may follow any table, as the screens not
yet under `/t/<id>/` do. The player's own page (LIV-011, #1457) also sends
`{type:"subscribe-player", token}` on its `/ws?tournament=<id>` socket: the server hashes the token, finds a
registered player of that tournament and answers `{type:"subscribed-player"}` once it listens on the tournament's
buffet channel (`buffet_<id>`, LISTENed only while a socket follows one of its players). An unknown, foreign,
withdrawn or deleted player's token, or a socket without `?tournament=`, gets `INVALID_PLAYER` (a bad message);
`{type:"error", code:"UNAVAILABLE", player:true}` means retry after a `resync`. A socket follows one player; a second
`subscribe-player` replaces the first. The buffet's confirm and undo send `{player, latestServingAt}` on that channel
in their transaction; the hub forwards only `{type:"serving", tournament, latestServingAt}`, with no player id or
name, to the sockets following that player. The token is never logged or sent back. The hub reads the table list through the app's shared pool, once every
15 s and on demand as described above. Nothing is kept beyond the open sockets, so two instances behave the same.

## Event shape (LIV-002)
```ts
type LiveEvent =
  | { kind: "score"; tournament: string; table: string; seq: number; match: string;
      sets: [number, number]; points: [number, number]; server: "A" | "B";
      setIndex: number; timeoutEndsAt: string | null }
  | { kind: "refresh"; tournament: string; table: string; seq: number;
      what: "match" | "queue" | "table" | "standings" | "bracket" | "stage" };
```
`tournament` is the id of the table's tournament (LIV-002 item 5); `seq` stays per table. The shape is the contract with every screen and stays the same when the transport moves to Durable
Objects (ADR 0026).

## Decisions settled by default while setting up (veto in an ADR or spec PR)
- Test runner Vitest; server tests against a real Postgres (a CI service container), never mocks.
- Translations in `apps/web/src/locales/sk/`; the server sends error codes only.
- Layout by module (ADR 0011, Proposed).

## Screens are ported from v0 (ADRs 0012, 0015)
The owner designs each screen in v0 and exports it to `design/v0/` (see its screen map). A port keeps the
markup, shadcn/ui components and Tailwind classes, and replaces only Next.js APIs (with Vite and
TanStack Router), mock data (with the RPC client and TanStack Query) and text (with `t()` keys in
`locales/sk/`, English translated into Slovak). What the export lacks is
composed from its existing parts.
