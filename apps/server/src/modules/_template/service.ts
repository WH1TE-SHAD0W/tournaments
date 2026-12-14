/**
 * Module service template (ADR 0011).
 *
 * Boundaries:
 * - Services hold all module business logic and are the ONLY place that queries
 *   the database (using `./schema.js` and `../../lib/db.js`).
 * - Cross-module calls are allowed ONLY through another module's exported
 *   `service.ts` functions — never import another module's `schema.ts`,
 *   `routes.ts`, or `validation.ts`.
 * - Pure tournament rules live in `@tournaments/rules`; call them here instead
 *   of re-implementing rules in the server.
 * - Mutations record audit entries and honour idempotency / optimistic locking (PLT-001).
 */
export {};
