import { createMiddleware } from 'hono/factory';
import { ERROR_CODES, errorResponse } from './errors.js';
import type { Auth } from '../modules/auth/auth.js';

/**
 * Middleware ensuring requests to `/api/admin/*` have a valid session with role `platform_admin`
 * (organisers get their access per tournament in #1025).
 * Returns 401 Unauthorized if no session or non-admin role (ADM-001 AC2, PLT-001).
 */
export function createAdminAuthMiddleware(authInstance?: Auth) {
  return createMiddleware(async (c, next) => {
    // Without an auth instance there is nothing to check a session against: refuse (fail closed).
    if (!authInstance) {
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }
    const session = await authInstance.api.getSession({
      headers: c.req.raw.headers,
    });

    if (!session || !session.user || session.user.role !== 'platform_admin') {
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }

    // Attach user/session to context for downstream handlers if needed
    c.set('user', session.user);
    c.set('session', session.session);

    return next();
  });
}
