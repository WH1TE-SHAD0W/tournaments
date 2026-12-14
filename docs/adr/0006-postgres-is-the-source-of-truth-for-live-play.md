# 0006. Postgres is the single source of truth for live play; events go out with NOTIFY in the write's transaction

- **Status:** Accepted
- **Date:** 2026-12-14
- **Source:** Product Spec v0.3 §3, §17.3, §17.4; `docs/04-live-system.md`

## Context
Every referee tap must reach the TV and phones within about 2 seconds, survive a dropped connection,
and never show a score that was not saved. The load is small: about 1 to 3 events per second.

## Decision
All entities live in PostgreSQL. Each match in play has one `LiveMatchState` row, overwritten on
every tap and removed when the match finishes. A tap updates that row and, **in the same
transaction**, issues `NOTIFY` on the table's channel with a per-table sequence number, so the event
goes out only if the write commits. The server `LISTEN`s and pushes events to subscribed screens over
WebSockets; screens fall back to polling every 3 seconds. Only finished sets and matches are stored
permanently; individual points are not history. Drizzle with a `pg` pool; ICU collation and
`unaccent` for Slovak names. No Redis.

## Consequences
One store, so writes and events cannot drift apart, and a reconnecting screen simply reloads the
current state. The app server is stateless, so a second instance can run behind the tunnel. NOTIFY
payloads are small (under 8000 bytes): score events carry the score, everything else is a refresh
signal. Each server instance holds one dedicated `LISTEN` connection outside the pool.

## Verification
No test result was provided. LIV-010 (load test on staging) verifies the load.

## Alternatives considered
- **Redis pub/sub:** not needed at 1 to 3 events per second, and writes and events could drift apart.
- **MySQL, SQLite, MongoDB:** no built-in transactional pub/sub; SQLite allows only one instance;
  MongoDB fits relational data badly.
- **Supabase Realtime:** connection quotas and monthly cost (ADR 0004).
