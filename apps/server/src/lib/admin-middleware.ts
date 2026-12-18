import { createMiddleware } from 'hono/factory';
import { ERROR_CODES, errorResponse } from './errors.js';
import type { Auth } from '../modules/auth/auth.js';
import type { ApprovalStatus, UserRole } from '../modules/auth/schema.js';

/** The signed-in console account, as the middleware below puts it on the context. */
export interface ConsoleUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
}

/** Hono environment of a console router: `c.get('user')` is the signed-in account. */
export interface ConsoleEnv {
  Variables: {
    user: ConsoleUser;
    session: unknown;
  };
}

/**
 * Every `/api/admin/*` request needs a valid session (ADM-001 item 2): without one `401`. Any role
 * passes (organiser or platform admin, approved or not); what each may do is checked per route by
 * `requirePlatformAdmin`, `requireApprovedAccount` and `requireTournamentAccess` (ADM-009 to ADM-011).
 * The role and approval are read from the database on every request, so an approval counts from
 * the account's next request (ADM-010 item 2).
 */
export function createConsoleSessionMiddleware(authInstance?: Auth) {
  return createMiddleware<ConsoleEnv>(async (c, next) => {
    // Without an auth instance there is nothing to check a session against: refuse (fail closed).
    if (!authInstance) {
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }
    const session = await authInstance.api.getSession({ headers: c.req.raw.headers });
    if (!session?.user) {
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }
    const { id, email, name, role, approvalStatus } = session.user;
    c.set('user', { id, email, name, role: role as UserRole, approvalStatus: approvalStatus as ApprovalStatus });
    c.set('session', session.session);
    return next();
  });
}

/**
 * Lets only a platform admin through (ADM-010). An organiser gets `status`: `403` on the account
 * approvals (ADM-010 item 3); `401`, as before organisers existed, on the routes that still act on one
 * fixed tournament until #1026 to #1028 move them under a tournament id (`requireTournamentAccess`).
 */
export function requirePlatformAdmin(status: 401 | 403) {
  return createMiddleware<ConsoleEnv>(async (c, next) => {
    if (c.get('user')?.role !== 'platform_admin') {
      return errorResponse(c, status, status === 403 ? ERROR_CODES.FORBIDDEN : ERROR_CODES.UNAUTHORIZED);
    }
    return next();
  });
}
