import type { QueryClient } from '@tanstack/react-query';
import type { SessionState } from './auth-api';

/** Query key of the guard's session check. The cache holds only the state word, never a user or a token. */
export const SESSION_KEY = ['admin', 'session'] as const;

/**
 * For the admin screens' own requests: when one answers 401 the session has ended, so say so
 * and the guard sends the visitor to sign-in (ADM-001 item 2, ADM-011 item 9).
 */
export function reportUnauthorized(queryClient: QueryClient): void {
  // Only while a guard is mounted (its query exists). A late 401 after the guard is gone must not leave a
  // "signed out" entry that throws the admin out right after a correct sign-in.
  if (!queryClient.getQueryCache().find({ queryKey: SESSION_KEY })) return;
  queryClient.setQueryData<SessionState>(SESSION_KEY, 'signed-out');
}

/** The page asked for, from the address bar (the one place that reads it). */
export function currentAdminPath(): string | null {
  return safeAdminPath(window.location.pathname + window.location.search + window.location.hash);
}

const AUTH_SCREENS = new Set([
  '/admin/sign-in',
  '/admin/sign-up',
  '/admin/forgot-password',
  '/admin/reset-password',
  '/admin/verify-email',
  '/admin/email-verified',
]);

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
  // Judge the decoded path too: %2e%2e, %2f and %5c must not hide a dot segment, a double slash or a sign-in screen.
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  const segments = decoded.split('/');
  if ([...decoded].some((c) => c.charCodeAt(0) < 32) || decoded.includes('\\') || decoded.includes('//') || segments.includes('..') || segments.includes('.')) return null;
  if (path.includes('//') || AUTH_SCREENS.has(decoded.replace(/\/$/, '').toLowerCase())) return null;
  return path + url.search + url.hash;
}
