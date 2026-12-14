# Technical decisions

## Hosting and deployment
- Self-hosted on the DkIT XCP-ng cluster (managed in XOA), in Docker Compose; VM-level HA restarts the VM on another host if one fails.
- Exposure through Cloudflare Tunnel (`cloudflared`, two replicas), Cloudflare proxy, Turnstile on registration, edge caching of static files. No inbound ports open at DkIT.
- Domain: a subdomain of a domain we own; DNS moves from Websupport to Cloudflare.
- Staging and production are separate Compose stacks on separate VMs. GitHub Actions builds the image to GHCR; deploy by changing the image tag in Compose or Arcane. CI has no access to DkIT.
- Later target: Cloudflare Workers (SPA on static hosting, Hono as a Worker, one Durable Object per table, Postgres through Hyperdrive).

## Application
pnpm monorepo: `apps/web` (React, Vite, TanStack Router and Query, Tailwind, shadcn/ui, i18next), `apps/server` (Hono on Node, zod, typed RPC, WebSockets, serves the SPA), `packages/rules` (pure functions).

## Database
PostgreSQL in the same Compose stack with a named volume. Drizzle with SQL migrations applied by a one-off `migrate` container. `pg` pool. ICU collation and `unaccent`. `pg_dump` every 15 minutes on event day to another cluster host; restore tested at the rehearsal. Redis not used.

## Auth and sessions
Better Auth (email + password, verification, reset), sessions in Postgres, two admins. Email by SMTP through a mailbox on our domain. Referee session is a signed cookie for 12 hours carrying the PIN version. PIN rate limit: 5 wrong attempts per device per 10 minutes, counted in Postgres. Personal links: 128-bit token in the query string, hash stored. Registration window key in the QR query string.

## Reliability
Sentry free tier on SPA and server with personal data stripped. External uptime monitor outside DkIT alerting a phone; checks the public address and `/health`. Cloudflare rate limiting plus per-IP and per-device limits in the app. Printed group sheets as the paper fallback.

## Alternatives considered
| Option | Why not |
|---|---|
| Vercel + Supabase | Monthly cost and realtime connection quotas (500 on Supabase Pro) for a one-day event |
| Cloudflare Workers now | Tooling still settling; kept as the later target |
| Next.js | Heavy for an app with no search-engine needs; harder to move to Workers or wrap with Capacitor |
| Laravel | Rules would exist twice (PHP and JavaScript); PHP cannot move to Workers |
| Flutter | Large web runtime is slow after a QR scan; mobile would need a second UI |
| Redis | Not needed at 1 to 3 events per second; writes and events could drift apart |
| MySQL, SQLite, MongoDB | No built-in transactional pub/sub; SQLite allows one instance; MongoDB fits relational data badly |

## Open questions
1. Is "kids" everyone under 18, and are women split by age?
2. Parental consent or a minimum age on the QR form?
3. Can players edit or withdraw their own registration?
4. Diploma layout, text, paper size, and who gets one (top three per division?).
5. A called player does not show: back into the queue behind the next match, or straight to a walkover after the no-show timer?
6. English switch on the registration form?
7. App name and logo; exact brand hex values (dark and warm orange, without the WTT name or logo).
8. Is age removed after the event, or kept with the results? (Spec v0.3 says removed.)
9. Does DkIT's IT policy allow hosting this event's personal data, including minors', on its cluster?
10. Which subdomain, and who holds the two admin accounts?
11. Who lends an iPhone for the 28 December rehearsal?
