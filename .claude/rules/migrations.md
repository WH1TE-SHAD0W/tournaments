---
paths:
  - "apps/server/migrations/**"
  - "apps/server/src/**/schema.ts"
  - "apps/server/src/db/**"
---

# Schema and migration guardrails

1. **Never edit an applied migration** (ADR 0010). Change the schema in
   `apps/server/src/modules/<module>/schema.ts` and generate a new migration with
   `pnpm --filter server db:generate`. Never hand-edit `apps/server/migrations/meta/`. Never use
   `drizzle-kit push`.
2. **Review the generated SQL** (PostgreSQL). A statement that drops, renames or rewrites a table
   that holds records needs the issue to say so.
3. **Schema and migrations must agree:** `pnpm --filter server db:generate` followed by
   `git status --porcelain apps/server/migrations` prints nothing.
4. **Any schema choice the spec or the issue does not settle is asked, not defaulted** (`AGENTS.md`
   §1 item 5): tables, columns, types, nullability, indexes, constraints, stored enum values.
5. Player names use the ICU `sk` collation; search uses `unaccent` (both extensions created in a
   migration). Secrets are stored as hashes only.
6. **No migrations after the 27 December 2026 freeze.**
7. Update `docs/data-model.md` via `documenter` when the schema changes.
8. Never apply migrations to staging or production yourself; the `migrate` container does it on
   deploy, which the owner runs.
