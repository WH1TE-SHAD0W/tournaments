# Roadmap: 14 to 29 December 2026

From the build plan handed over on 14 December (`context/handover-2026-12-14/06-build-plan.md`). Code
freeze **27 December**, rehearsal at the venue **28 December**, event **29 December**. Everything in
the MVP list (`context.md` §4) must work at the freeze; there is no cut list. Each wave is a batch of
issues; when its last issue closes, run `/retro <wave>` (ADR 0003). `documenter` keeps this page
current after merges; feature PRs never edit it.

## Status
<!-- roadmap-status:start -->
No issues filed yet. Next step: break each wave into epics and tasks with the `feature-breakdown`
skill, citing the requirement IDs below.
<!-- roadmap-status:end -->

## Wave 0 — start immediately, not code (owner)
Slow-lead items, in parallel with wave 1:
- Confirm DkIT's IT policy allows hosting this event's personal data, including minors', on its
  cluster (PRV-006; `context.md` §8 item 9). **Blocks real registrations.**
- Pick the subdomain and decide who holds the two admin accounts (§8 item 10).
- Move the domain's DNS from Websupport to Cloudflare (free plan); copy MX, SPF and DKIM, DNS only.
- Arrange an iPhone for the 28 December rehearsal (§8 item 11).
- Answer the open questions in `context.md` §8; each unblocks the requirements it names.
- **Design the screens in v0** and export them to `design/v0/` (see its screen map) (ADR 0012), in wave order:
  the theme and registration before wave 2's screens, the referee app before wave 3, the control room
  and TV before wave 4, the bracket before wave 5, the dashboard, player page and admin exports before
  wave 6. A screen task stays **design pending** until its design is there; agents never design one.

## Waves
| Wave | Days | Focus | Requirements |
|---|---|---|---|
| 1 | 14–15 Dec | pnpm monorepo, CI (lint, types, unit tests, build), GitHub Actions → GHCR, Compose stacks for staging and production, Cloudflare Tunnel (2 replicas), Drizzle schema and `migrate` container, i18next set-up, theme tokens, Slovak seed script. `packages/rules` with tests: scoring, serve, Berger, groups, standings | PLT-001, PLT-003, PLT-008, PLT-009, PLT-011 (item 1), PLT-012, I18N-001–I18N-005, RUL-001–RUL-008, RUL-014, FAC-009, FAC-016 |
| 2 | 16–17 Dec | Better Auth (two admins), tournament setup, shared registration pool, QR registration with window key, Turnstile and rate limiting, divisions with suggested splits, groups UI (shuffle, pinning, swap, move), start a division | ADM-001, ADM-002, ADM-004, ADM-005, REG-001–REG-007, PLT-004, DIV-001–DIV-010, I18N-006 |
| 3 | 18–19 Dec | Live path: `LiveMatchState`, transactional `NOTIFY`, WebSocket push, sequence numbers, polling fallback. Referee flow: PIN session and rate limit, match list, start with name, lock and takeover, tap-to-score, set and match prompts, undo, serve, timeout, offline queue | LIV-001–LIV-007, LIV-009, SCO-001–SCO-014 |
| 4 | 20–21 Dec | Per-table queues and dealing from Berger order, control room, TV tables view with timers and next games, two-page split above 6 tables | RUL-012, RUL-013, TAB-001–TAB-006, DSH-002, DSH-007 |
| 5 | 22–23 Dec | Qualification, cross-group ranking, tie decider, bracket modes, bracket diagram, advancement, third-place match, TV playoff fade | RUL-009–RUL-011, BRK-001–BRK-006, DSH-004, DSH-005 |
| 6 | 24–25 Dec | Export CSV and PDF, diplomas, delete-a-player action, public dashboard tabs, player page, Slovak string pass, Sentry, uptime monitor with `/health`, `pg_dump` every 15 minutes. Load test on staging with 250 viewers and 10 referees | ADM-003, ADM-006–ADM-008, PRV-001–PRV-005, DSH-001, DSH-003, DSH-006, PLT-002, PLT-005–PLT-007, PLT-010, I18N-007, LIV-008, LIV-010 |
| 7 | 26–27 Dec | Dress rehearsal with seeded players and auto-played matches, fixes, restore test of a backup, printed group sheets, **freeze on 27 Dec** | PLT-011 (item 2), PLT-007 (item 2) |
| — | 28 Dec | Rehearsal at the venue, including a real iPhone run of the referee flow | — |
| — | 29 Dec | **Event** | — |

The factory requirements not listed (FAC-002, FAC-005, FAC-008, FAC-012–FAC-015) are improvements
to the delivery process; schedule them only if they save time before the freeze.

## Tests across the waves
- Unit (`packages/rules`): Berger orders for 3 to 6, group balancing, ranking, tie decider, bracket
  modes with the worked examples in `docs/01-rules.md`, serve, set and match completion, undo.
- Playwright (WebKit) at phone and TV sizes: register a player and see them in the pool; score a full
  match and see it on the TV and in the standings.
- Load test on staging: 250 simulated viewers plus 10 referees tapping.

## Release
Freeze on 27 December. Rollback is redeploying the previous image tag. No database migrations after
the freeze.

## Retros
| Wave | Date | Lesson issues |
|---|---|---|
| — | — | — |
