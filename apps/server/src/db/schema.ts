/**
 * Combined Drizzle PostgreSQL schema (ADR 0010, ADR 0011).
 *
 * Each module defines its tables in `apps/server/src/modules/<module>/schema.ts`
 * and is re-exported here so `drizzle(pool, { schema })` and `drizzle-kit`
 * share a single view of the schema:
 * - registration
 * - divisions
 * - scoring
 * - live
 * - tables
 * - playoffs
 * - public
 * - admin
 * - privacy
 * - idempotency
 * - buffet
 * - exports (diploma templates)
 * - sponsors
 * - detection (players in the SSTZ register)
 */
export * from '../modules/idempotency/schema.js';
export * from '../modules/audit/schema.js';
export * from '../modules/rate-limit/schema.js';
export * from '../modules/tournament/schema.js';
export * from '../modules/auth/schema.js';
export * from '../modules/registration/schema.js';
export * from '../modules/divisions/schema.js';
export * from '../modules/divisions/group-schema.js';
export * from '../modules/tables/schema.js';
export * from '../modules/scoring/schema.js';
export * from '../modules/scoring/live-schema.js';
export * from '../modules/buffet/schema.js';
export * from '../modules/exports/schema.js';
export * from '../modules/sponsors/schema.js';
export * from '../modules/detection/schema.js';
