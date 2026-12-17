# Architecture

How the code is laid out and how a request travels. Decisions: ADRs 0004–0011. Behaviour:
`docs/specs/`. Nothing is scaffolded yet (wave 1); this page is the target the scaffold builds, and
`documenter` keeps it true as code lands.

## The pieces

```
 Phone / TV browser ──HTTPS + WSS──▶ Cloudflare (proxy, edge cache, Turnstile, rate limit)
                                         │  Cloudflare Tunnel (cloudflared × 2), no inbound ports
                                         ▼
                              apps/server  (Hono on Node, one process, no state of its own)
                              ├─ serves the built SPA (apps/web/dist)
                              ├─ /api/*  typed RPC endpoints, zod-validated
                              ├─ /ws     WebSocket: per-table subscriptions
                              └─ one LISTEN connection ◀── NOTIFY ──┐
                                         │ pg pool                   │
                                         ▼                           │
                              PostgreSQL (named volume) ─────────────┘
                              live state + NOTIFY in one transaction
```

Every screen is the React SPA in `apps/web`. The rules both sides need live in `packages/rules` and
are imported by both.

## Repository layout

```
apps/
  server/
    src/
      index.ts                 Hono app: middleware, routes mounted per module, static SPA, /health
      lib/                     db (pg pool, Drizzle), auth (Better Auth, referee cookie), audit,
                               events (NOTIFY, LISTEN, WebSocket hub), rate-limit, errors, redact
      db/schema.ts             combines every module's schema
      modules/<module>/        routes.ts · service.ts · schema.ts · validation.ts   (ADR 0011)
    migrations/                generated SQL (ADR 0010); never edit an applied one
  web/
    src/
      routes/                  TanStack Router routes (typed query params: ?t=, ?token=)
      features/<module>/       screens and hooks per module (registration, referee, admin,
                               divisions, control-room, playoffs, dashboard, tv)
      lib/                     RPC client, live subscription, offline tap queue
      locales/sk/              i18next translation files (ADR 0008)
      components/ui/           shadcn/ui components, as the v0 designs use them
      styles/theme.css         every colour as a CSS variable, from design/v0 (app/globals.css) (PLT-012)
packages/
  rules/src/                   pure functions (RUL-*), tested with Vitest
design/v0/                     the owner's v0 exports, read-only: the source of the look
                               (ADRs 0012, 0015); ported into apps/web/src/features/<feature>/
e2e/                           Playwright, WebKit, phone 390×844 and TV 1920×1080
load/                          load test for 250 viewers + 10 referees (LIV-010)
compose/                       staging and production Compose files, .env.example
```

Modules on the server: `registration`, `divisions`, `scoring`, `live`, `tables`, `playoffs`,
`public`, `config` (the two public settings the web app needs at start), `admin`, `privacy`. A module uses another only through that module's `service.ts`.

## Who may call what

| Caller | How it is checked | Routes |
|---|---|---|
| Public | nothing, rate-limited | `GET /ws` (LIV-004: read-only WebSocket, Origin checked, socket caps instead of the rate limit), `GET /api/public/*` (PLT-002), `GET /api/player?token=` (REG-003 items 3-4: the player's own page by a 128-bit personal link, no login, no-store, not rate-limited), `GET /api/config` (PLT-002 item 3: the Turnstile site key and the browser's Sentry address, nothing else), `GET /health` |
| Registrant | open window + key hash match + Turnstile + per-IP limit | `GET/POST /api/register?t=` (REG-001, REG-002) |
| Player | token hash match | `GET /api/player?token=` (REG-003) |
| Referee | signed cookie whose PIN version matches the tournament's | `/api/referee/*` (SCO-*) |
| Admin | Better Auth session, role `admin` | `/api/admin/*` (ADM-*, DIV-*, TAB-*, BRK-*, PRV-*) |
| Admin signing in | JSON only, `Origin` equal to `APP_ORIGIN`, wrong passwords counted per browser (ADM-001) | `/api/auth/*`: only sign-in, sign-out, get-session, password reset and e-mail verification; sign-up and everything else answer `404` |

A new public route needs a spec requirement that asks for it.

## A tap, end to end (LIV-001 to LIV-003)
1. The phone sends `POST /api/referee/matches/:id/tap` with `{ player, seq, deviceId, requestId }`.
2. The server checks the cookie, the lock (SCO-004) and that `seq` is the match's next one.
3. In one transaction: compute the new score with `packages/rules`, update `LiveMatchState`, bump the
   table's sequence number, `NOTIFY table_<id>` with the score event.
4. On commit, every instance's `LISTEN` connection receives the event and pushes it to the WebSocket
   clients subscribed to that table.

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
full protocol are in `modules/live/hub.ts`. The hub reads the table list through the app's shared pool, once every
15 s and on demand as described above. Nothing is kept beyond the open sockets, so two instances behave the same.

## Event shape (LIV-002)
```ts
type LiveEvent =
  | { kind: "score"; table: string; seq: number; match: string;
      sets: [number, number]; points: [number, number]; server: "A" | "B";
      setIndex: number; timeoutEndsAt: string | null }
  | { kind: "refresh"; table: string; seq: number;
      what: "match" | "queue" | "table" | "standings" | "bracket" | "stage" };
```
The shape is the contract with every screen and stays the same when the transport moves to Durable
Objects (ADR 0004).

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
