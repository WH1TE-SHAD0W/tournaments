import type { Context } from 'hono';
import { clearAppCookie, getAppCookie } from '../../lib/cookies.js';

/** The referee session cookie (SCO-001). */
export const REFEREE_COOKIE_NAME = 'referee_session';

/** Ends the referee session in this browser: sign-out, or a buffet sign-in replacing it (BUF-011 item 1). */
export function clearRefereeSession(c: Context): void {
  clearAppCookie(c, REFEREE_COOKIE_NAME);
}

/** BUF-011: a buffet sign-in replaces a referee session, if this browser holds one (no extra cookie otherwise). */
export function replaceRefereeSession(c: Context): void {
  if (getAppCookie(c, REFEREE_COOKIE_NAME) !== undefined) clearRefereeSession(c);
}
