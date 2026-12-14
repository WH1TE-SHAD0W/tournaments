# Build plan (14 to 27 December 2026)

Code freeze is 27 December and the rehearsal at the venue is 28 December. Everything in the MVP list must work at the freeze. Start the slow-lead items (DNS, tunnel, DkIT approval) on day one, in parallel with code.

## Start immediately (not code)
- Confirm DkIT's IT policy allows hosting this event's personal data, including minors', on its cluster (open question).
- Pick the subdomain and decide who holds the two admin accounts.
- Move the domain's DNS from Websupport to Cloudflare (free plan); copy MX, SPF and DKIM records and set them to DNS only.
- Arrange an iPhone for the 28 December rehearsal.

## Schedule
| Days | Focus |
|---|---|
| 14-15 Dec | pnpm monorepo, CI (lint, types, unit tests, build), GitHub Actions to GHCR, Compose stacks for staging and production on their own VMs, Cloudflare Tunnel with two `cloudflared` replicas, Drizzle schema and migrate container, i18next setup, theme tokens, Slovak seed script. `packages/rules` with tests: scoring, serve, Berger, groups, standings. |
| 16-17 Dec | Better Auth (two admins), tournament setup, shared registration pool, QR registration with window key, Turnstile and rate limiting, divisions with suggested splits, groups UI (shuffle, pinning, swap, move), start a division. |
| 18-19 Dec | Live path: `LiveMatchState`, transactional `NOTIFY`, WebSocket push, sequence numbers, polling fallback. Referee flow: PIN session and rate limit, match list, start with name, lock and takeover, tap-to-score, set and match prompts, undo, serve, timeout, offline queue. |
| 20-21 Dec | Per-table queues and dealing from Berger order, control room, TV tables view with timers and next games, two-page split above 6 tables. |
| 22-23 Dec | Qualification, cross-group ranking, tie decider, bracket modes, bracket diagram, advancement, third-place match, TV playoff fade. |
| 24-25 Dec | Export CSV and PDF, diplomas, delete-a-player action, public dashboard tabs, player page, Slovak string pass, Sentry, UptimeRobot with `/health`, `pg_dump` every 15 minutes to another cluster host. Load test on staging with 250 viewers and 10 referees. |
| 26-27 Dec | Dress rehearsal with seeded fake players and auto-played matches, fixes, restore test of a backup, printed group sheets, freeze on 27 Dec. |
| 28 Dec | Rehearsal at the venue, including a real iPhone run of the referee flow. |

## Tests
- Unit (`packages/rules`): Berger orders for 3 to 6, group balancing, ranking, tie decider, bracket modes with the worked examples in docs/01, serve, set and match completion, undo.
- Playwright (WebKit) at phone and TV sizes: register a player and see them in the pool; score a full match and see it on the TV and in standings.
- Load test on staging: 250 simulated viewers plus 10 referees tapping.

## Release
Freeze on 27 December. Rollback is redeploying the previous image tag. No database migrations after the freeze.
