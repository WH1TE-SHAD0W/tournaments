# Table Tennis Tournament App: instructions for Claude Code

A phone-first web app that runs a one-day table tennis tournament. Players register by QR code, referees score by tapping, admins run everything, and a live TV dashboard shows every table. The whole UI is in Slovak. Source of truth for requirements: Product Spec v0.3 (summarised in `docs/`).

## Hard facts
- First real event: **29 December 2026** in Slovakia, about 70 players, load tested for **250 viewers plus 10 referees tapping**.
- **Code freeze 27 December.** Dress rehearsal at the venue on **28 December**. Everything in the MVP list must work by the freeze; there is no cut list.
- One tournament at a time, one day. Reusable and flexible to event needs.

## Read these first
- docs/01-rules.md: tournament rules and algorithms
- docs/02-flows.md: roles, screens and flows
- docs/03-data-and-api.md: stored data, actions and privacy
- docs/04-live-system.md: live scoring over Postgres events and WebSockets
- docs/05-slovak.md: language and glossary
- docs/06-build-plan.md: ordered tasks, tests, CI, infrastructure
- docs/decisions.md: technical decisions, alternatives rejected, open questions

## Stack (decided)
- pnpm monorepo, TypeScript everywhere
  - `apps/web`: React SPA built with Vite, TanStack Router (typed query params) and TanStack Query, Tailwind + shadcn/ui, i18next + react-i18next (Slovak default)
  - `apps/server`: Hono on Node, zod validation, Hono typed RPC client, WebSockets, serves the built SPA
  - `packages/rules`: pure functions only, shared by phone and server
- PostgreSQL with Drizzle (SQL migrations in the repo, `pg` pool). No Redis.
- Admin auth: Better Auth (email + password, verification, reset), sessions in Postgres, two admin accounts, `role` column on users.
- Hosting: Docker Compose on the DkIT XCP-ng cluster behind Cloudflare Tunnel; images built by GitHub Actions and pushed to GHCR. Later target: Cloudflare Workers.

## Working rules
1. Rules logic (scoring, serve, Berger tables, groups, ranking, brackets, dealing matches into table queues) lives in `packages/rules`, pure and unit-tested from the worked examples in docs/01.
2. No hard-coded user-facing text. Every string comes from the Slovak translation files.
3. Postgres is the source of truth. Every tap updates the match's live state row and, in the same transaction, sends `NOTIFY` on that table's channel with a sequence number. See docs/04.
4. Only finished sets and matches are kept permanently. Individual points are not stored as history.
5. Referees have no records: one shared PIN. The name typed at match start is saved on that match only.
6. Public screens show full player names. Sex is visible to the admin only and age is never shown publicly.
7. Personal-link tokens and the registration key are stored only as hashes; send `Referrer-Policy: no-referrer`; strip names and tokens from error reports.
8. Every admin action, takeover and undo goes into the audit log.
9. Colours are CSS variables in one file (dark, warm orange accent). Never use the WTT name, logo or artwork.
10. Small commits, short-lived branches, CI green before merge. No database migrations after the freeze.

## Out of scope for the first event
Payments, native apps (PWA only; Capacitor later), doubles, seeding, rest time, cards and warnings, sound, multi-day leagues, rankings across tournaments, an Organiser role, an admin diagnostics page.

## Definition of done for a feature
Unit tests pass, every string comes from the Slovak translation files, checked at phone and TV size in Playwright's WebKit browser, audit entries written, no personal data in logs. A real iPhone run of the referee flow happens at the rehearsal.
