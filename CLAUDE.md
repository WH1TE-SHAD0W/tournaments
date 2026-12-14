# tournaments — repository instructions

A phone-first web app that runs a one-day table tennis tournament: players register by QR code,
referees score by tapping, admins run everything, and a live TV dashboard shows every table. The
whole UI is in Slovak. pnpm monorepo: React SPA (`apps/web`) → Hono on Node (`apps/server`) →
PostgreSQL, with the tournament rules as pure functions in `packages/rules`. Self-hosted in Docker
Compose behind Cloudflare Tunnel.

@context.md

## Hard facts
- First real event **29 December 2026** in Slovakia, about 70 players; load-tested for **250
  viewers plus 10 referees tapping**.
- **Code freeze 27 December.** Rehearsal at the venue 28 December. Everything in the MVP list
  (`context.md` §4) must work by the freeze; there is no cut list.
- **No database migrations after the freeze.**

## Sources of record
- **Intent:** `context.md` (above). Why decisions were made: `context/brainstorm-log.md`. The
  original hand-over (Product Spec v0.3 and its summaries) is kept verbatim in
  `context/handover-2026-12-14/`; never edit it.
- **Behaviour:** the living module specs in `docs/specs/` (ADR 0002). A requirement exists only
  there, as a numbered ID such as `RUL-004`. New or changed behaviour goes into a spec PR first.
- **Design and background:** `docs/01-rules.md` to `docs/05-slovak.md` (rules and algorithms, flows,
  data and API, live system, Slovak), `docs/architecture.md`, `docs/data-model.md`. Decisions:
  `docs/adr/`. Plan: `docs/roadmap.md`.
- **Tickets:** GitHub Issues in the repository behind `origin` (`git remote get-url origin`).
  Resolve `owner/repo` from `origin` for every `gh` call. Take the issue number from the request; if
  it cannot be fetched, stop and say so. Never substitute a similar issue. An issue is a work item:
  it cites the requirement IDs it implements and sets the scope.
- When the spec, the ticket, `context.md`, the design docs and the code disagree, the spec decides
  the behaviour and the ticket decides the scope. Report the disagreement; never settle it in code.

## Boundaries
- Application code: `apps/server/src/`, `apps/server/migrations/`, `apps/web/src/`,
  `packages/rules/src/` (owned by `developer`). Tests: `**/*.test.ts`, `**/*.test.tsx`, `e2e/`,
  `load/` (owned by `tester`). Docs: `docs/` and the root `README.md` (owned by `documenter`),
  except `docs/specs/` (owned by `spec-writer`; an implementation PR changes only the Status and
  Delivered by lines of what it delivers). Factory files: `CLAUDE.md`, `AGENTS.md`, `.claude/`,
  `.github/workflows/`, `.github/ISSUE_TEMPLATE/` (owned by `factory-steward`, through approved
  `factory:lesson` issues, ADR 0003). Infrastructure: `compose/`, `Dockerfile`, `.github/workflows/`
  change only through an issue that says so.
- `context.md` and `context/` are human-owned intent. Edit them only when the human asks.
- **`design/v0/` is the owner's screen design, read-only for agents** (ADR 0012). Every screen is
  ported from it; no agent designs a screen, component, state or copy that is not there. See
  *Frontend design* below.
- Never deploy, change a running stack, touch the DkIT VMs, Cloudflare (DNS, Tunnel, Turnstile) or
  GHCR tags, or run migrations against staging or production, unless the human explicitly asks.
- Keep the architecture (ADRs 0005, 0006, 0010, 0011):
  - **Rules:** every tournament rule (scoring, serve, Berger tables, groups, standings, ranking,
    qualification, brackets, dealing matches into table queues) lives in `packages/rules`: pure
    functions, no I/O, no clock, no randomness except an injected generator, unit-tested from the
    worked examples in `docs/01-rules.md`. The server and the phone both call it; neither
    re-implements it.
  - **Server layout:** one folder per module under `apps/server/src/modules/<module>/` (routes,
    service, schema, validation). Routes only call services; services are the only place that
    queries. A module calls another module only through its service's exported functions.
  - **Data:** Drizzle with one schema file per module, combined in `apps/server/src/db/schema.ts`.
    Never edit an applied migration; generate a new one into `apps/server/migrations/` with
    `pnpm --filter server db:generate` and review the SQL. Never hand-edit the migrations' `meta/`.
  - **Live path:** every tap updates the match's `LiveMatchState` row and, in the same transaction,
    sends `NOTIFY` on that table's channel with a per-table sequence number (docs/04). Only finished
    sets and matches are kept; individual points are never stored as history. The app server keeps
    no state of its own.
  - **Mutations:** every data change is an HTTP endpoint, validated with zod, called through Hono's
    typed RPC client, carrying a request id (idempotency) and, for a match, its version (optimistic
    locking). Every admin action, takeover, undo and score change writes an audit entry.

## Frontend design comes from v0 (ADR 0012)
- The owner designs every screen in v0 and exports it to `design/v0/` (screen map in `design/v0/README.md`).
  Agents **port** it into `apps/web/src/features/<feature>/`: same layout, components, Tailwind
  classes, spacing, colours, icons and copy. Change only what cannot run here: Next.js APIs →
  Vite/TanStack Router, mock data → typed RPC client + TanStack Query, fake handlers → real calls.
- **Don't invent, translate.** Every visible string moves to `apps/web/src/locales/sk/`. Slovak text
  is kept verbatim; English or placeholder text is translated into Slovak (glossary in
  `docs/05-slovak.md`), keeping its meaning, never rewritten into new copy.
- A screen task without its v0 design is **design pending** and does not start. A state, element or
  string the design lacks (loading, empty, error, offline, a confirmation) is not designed by the
  agent: reuse a pattern that already appears in a v0 design if it fits exactly, otherwise ask the
  owner in the issue's one batch of questions.
- **The spec is the source of truth; the v0 prototype is the look.** Where the prototype differs
  from `docs/specs/`, the port follows the spec and changes only what the requirement forces; that
  port is correct, not a design deviation. Prototype elements no requirement asks for are not built;
  list them in the PR.

## Working rules
1. No hard-coded user-facing text. Every string comes from the Slovak translation files
   (`apps/web/src/locales/sk/`); the server answers with error codes, never with prose.
2. Public screens show full player names. **Sex is visible to the admin only; age is never shown
   publicly.** Public endpoints return public fields only.
3. Referees have no records: one shared PIN. The name typed at match start is saved on that match only.
4. Personal-link tokens, the registration key and the referee PIN are stored only as hashes; send
   `Referrer-Policy: no-referrer`; strip names and tokens from logs and error reports.
5. Colours are CSS variables in one file, taken from the v0 theme export (`design/v0/` (`app/globals.css`));
   dark with a warm orange accent. Never use the WTT name, logo or artwork.
6. Sort names with `Intl.Collator('sk')` in the app and ICU collation in Postgres; search ignores
   diacritics through `unaccent`.
7. Small commits, short-lived branches, CI green before merge.

## Planning, testing, commits
- Before editing, give a short plan: which files change, which tests are added, and which
  requirement each change serves.
- Every business-logic change gets at least one test per acceptance item, named with the
  requirement ID (`it("RUL-004 AC2: nobody plays twice in a round")`). `packages/rules` and
  `apps/server` use Vitest (the server against a real Postgres, never mocks of it); screens use
  Playwright in WebKit at phone (390×844) and TV (1920×1080) size. Synthetic data only: the Slovak
  sample names in `docs/05-slovak.md`.
- **Definition of done:** tests pass, every string comes from the Slovak translation files, checked
  at phone and TV size in Playwright's WebKit browser, audit entries written, no personal data in
  logs. (A real iPhone run of the referee flow happens at the 28 December rehearsal.)
- Never claim tests pass without running them. Quote the summary line.
- Follow `AGENTS.md` for the issue → branch → PR flow (`docs/workflow.md` is the owner's side).
  Work on a branch `<type>/<N>-<slug>`, never on `main`. Use Conventional Commits with `Refs #N`.
  Stage only your own files. Push your own issue branch and open its PR; **never merge**, never push
  to `main`, never force-push. The owner merges.

## Privacy & security
- Player data (names, ages, sex, phone, email, personal links) never goes in logs, errors,
  fixtures, issues or commits. Treat the repository as public. Some players are minors.
- Three ways in, nothing else: admin routes need a Better Auth session with role `admin`; referee
  routes need the signed referee cookie whose PIN version matches the tournament's; public routes
  (registration with a valid window key and Turnstile, public reads, the player page by token) are
  listed in `docs/architecture.md`. A new public route needs a spec requirement that asks for it.
- Validate all input server-side with zod and use parameterised SQL (Drizzle) only. Render user
  content only through React's escaping, never `dangerouslySetInnerHTML` or `innerHTML`.
- Rate-limit registration per IP and the referee PIN per device, counted in Postgres.
- Deleting personal data happens only through the actions the privacy spec defines (deleting a
  player; removing age and sex after the event). Anything else is cancelled or withdrawn, not
  deleted.

## Destructive operations
Never run `rm -rf`, `git reset --hard`, `git clean -f`, force pushes, `DROP`/`TRUNCATE`, `docker
compose down -v`, `docker volume rm`, `drizzle-kit push` or `drizzle-kit drop`. A hook blocks the
obvious ones (`.claude/hooks/block-dangerous-commands.mjs`). Never print, copy or stage a `.env`
file (`.claude/hooks/secrets-guard.mjs`).

## Out of scope for the first event
Payments, native apps (PWA only; Capacitor later), doubles, rest time, cards and warnings, sound,
multi-day leagues, rankings across tournaments, an Organiser role, an admin diagnostics page.

## Commands (once scaffolded, wave 1)
```
pnpm install
pnpm db:up                       # local Postgres in Docker
pnpm --filter server db:migrate  # apply migrations locally
pnpm seed                        # Slovak sample data
pnpm dev                         # server on :3000, Vite on :5173 (proxies /api and /ws)
pnpm typecheck
pnpm test                        # Vitest: rules + server
pnpm e2e                         # Playwright, WebKit, phone and TV sizes
pnpm --filter server db:generate # new migration from the schema
```
