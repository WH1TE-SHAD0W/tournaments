import type { QueryClient } from '@tanstack/react-query';
import type { SessionState } from './auth-api';

/** Query key of the guard's session check. The cache holds only the state word, never a user or a token. */
export const SESSION_KEY = ['admin', 'session'] as const;

/**
 * For the admin screens' own requests: when one answers 401 the session has ended, so say so
 * and the guard sends the visitor to sign-in and back (ADM-001 item 2).
 */
export function reportUnauthorized(queryClient: QueryClient): void {
  queryClient.setQueryData<SessionState>(SESSION_KEY, 'signed-out');
}

const AUTH_SCREENS = new Set(['/admin/sign-in', '/admin/forgot-password', '/admin/reset-password', '/admin/verify-email']);

/**
 * The page to come back to after signing in. Only a path inside this app that is `/admin` or starts with a single
 * `/admin/` is accepted; anything else (another site, `//host`, a backslash trick, a sign-in screen) gives null.
 */
export function safeAdminPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512) return null;
  if (!value.startsWith('/admin') || value.includes('\\') || [...value].some((c) => c.charCodeAt(0) < 32)) return null;
  let url: URL;
  try {
    url = new URL(value, 'http://app.invalid');
  } catch {
    return null;
  }
  if (url.origin !== 'http://app.invalid') return null;
  const path = url.pathname;
  if (path !== '/admin' && !path.startsWith('/admin/')) return null;
  if (path.includes('//') || AUTH_SCREENS.has(path.replace(/\/$/, ''))) return null;
  return path + url.search + url.hash;
}
