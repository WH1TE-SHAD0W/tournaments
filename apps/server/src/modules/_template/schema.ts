/**
 * Module Drizzle schema template (ADR 0010, ADR 0011).
 *
 * Boundaries:
 * - Define this module's PostgreSQL tables with Drizzle (`pgTable`) here.
 * - Export tables to be combined in `apps/server/src/db/schema.ts` for migrations.
 * - Only this module's `service.ts` may query these tables directly.
 */
export {};
