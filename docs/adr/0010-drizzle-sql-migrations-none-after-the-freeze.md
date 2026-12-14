# 0010. Drizzle with SQL migrations in the repository; never edit an applied migration; none after the freeze

- **Status:** Accepted
- **Date:** 2026-12-14
- **Source:** Product Spec v0.3 §17.1, §17.4

## Context
The schema evolves quickly over two weeks, then must not change during the rehearsal and the event,
when a failed migration would have no time to be fixed.

## Decision
The schema is written in Drizzle, one file per module under `apps/server/src/modules/<module>/schema.ts`,
combined in `apps/server/src/db/schema.ts`. SQL migrations are generated with
`pnpm --filter server db:generate` into `apps/server/migrations/`, reviewed, committed, and applied
by the one-off `migrate` container before the app starts. An applied migration is never edited and
its `meta/` folder is never hand-edited; `drizzle-kit push` is never used. Schema and migrations must
agree (CI). **No migrations after the 27 December freeze.** Any schema change is gated: it is asked,
not defaulted (AGENTS.md §1).

## Consequences
The data model must be complete for the MVP by the freeze. Rollback after the freeze is only an image
tag change because the schema does not move.

## Verification
No test result was provided.

## Alternatives considered
- **`drizzle-kit push`:** no reviewable SQL, no history, unsafe on production.
