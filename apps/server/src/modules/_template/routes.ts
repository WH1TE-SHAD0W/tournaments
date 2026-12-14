import { Hono } from 'hono';
// Import domain operations only from this module's service:
// import * as service from "./service.js";
// Import zod input schemas from this module's validation:
// import { ... } from "./validation.js";

/**
 * Module Hono router template (ADR 0011).
 *
 * Boundaries:
 * - Routes handle HTTP concerns, auth/role checks, and input validation only.
 * - Routes call functions from `./service.js` only; never query Postgres here.
 * - Tournament rules live in `@tournaments/rules` and are called from `service.ts`.
 * - Return error codes (never user-facing prose); mutations follow PLT-001.
 */
export const templateRoutes = new Hono();
