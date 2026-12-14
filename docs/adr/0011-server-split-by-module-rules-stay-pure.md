# 0011. Server code is split by module; routes call services; rules stay in packages/rules

- **Status:** Proposed (settled by default on 2026-12-14 while setting up the repository; the owner may veto)
- **Date:** 2026-12-14
- **Source:** `CLAUDE.md` (*Boundaries*); ADR 0005

## Context
Several agents build modules in parallel on a two-day cadence. Without a fixed layout they collide in
shared files and put rule logic in route handlers, where the phone cannot reuse it.

## Decision
`apps/server/src/modules/<module>/` holds one module: `routes.ts` (Hono routes, validation only),
`service.ts` (the logic and the only place that queries), `schema.ts` (Drizzle tables),
`validation.ts` (zod). A module uses another only through that module's `service.ts` exports. Shared
infrastructure (db, auth, audit, events, rate limits) lives in `apps/server/src/lib/`. Any tournament
rule is a pure function in `packages/rules` that both server and SPA import; services call it, they
never re-implement it. The SPA mirrors the modules under `apps/web/src/features/<module>/`.

## Consequences
Parallel work touches separate folders. Cross-module calls are visible in imports. The architecture
check that enforces it is not built yet.

## Verification
No test result was provided.

## Alternatives considered
- **Split by type** (`routes/`, `services/` at the top): one feature touches every folder and parallel
  branches conflict more.
