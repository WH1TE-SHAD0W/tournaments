/**
 * The only place that knows Better Auth's HTTP routes (ADM-001 item 1).
 * If the server's route changes, change it here and nowhere else.
 * The password is sent in the JSON body of one request and never kept anywhere.
 */
const SIGN_IN_PATH = '/api/auth/sign-in/email';
const SIGN_OUT_PATH = '/api/auth/sign-out';
const SESSION_PATH = '/api/auth/get-session';
const REQUEST_RESET_PATH = '/api/auth/request-password-reset';
const RESET_PATH = '/api/auth/reset-password';
/** Where the emailed link lands; Better Auth appends ?token=... or ?error=INVALID_TOKEN. */
export const RESET_PAGE_PATH = '/admin/reset-password';

/**
 * Password length limits. Read from better-auth 1.7.30, dist/context/create-context.mjs
 * (minPasswordLength || 8, maxPasswordLength || 128) and dist/utils/password.mjs (compares string length).
 * If the server config changes them, change them here too.
 */
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

export type SignInResult =
  | { kind: 'ok' }
  | { kind: 'invalid' }
  | { kind: 'not-verified' }
  | { kind: 'rate-limited'; retryAfterSeconds: number | null }
  | { kind: 'network' }
  | { kind: 'error' };

async function readCode(res: Response): Promise<string | null> {
  try {
    const body: unknown = await res.json();
    if (body && typeof body === 'object' && 'code' in body && typeof body.code === 'string') {
      return body.code;
    }
  } catch {
    // An empty or non-JSON body carries no code.
  }
  return null;
}

function readRetryAfter(res: Response): number | null {
  const raw = res.headers.get('X-Retry-After') ?? res.headers.get('Retry-After');
  if (raw === null) return null;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/** Sends the credentials; maps the server's answer to one result kind. */
export async function signInWithEmail(email: string, password: string): Promise<SignInResult> {
  let res: Response;
  try {
    res = await fetch(SIGN_IN_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify({ email, password }),
    });
  } catch {
    return { kind: 'network' };
  }
  if (res.ok) return { kind: 'ok' };
  if (res.status === 429) return { kind: 'rate-limited', retryAfterSeconds: readRetryAfter(res) };
  const code = await readCode(res);
  if (res.status === 403 && code === 'EMAIL_NOT_VERIFIED') return { kind: 'not-verified' };
  if (res.status === 401 || code === 'INVALID_EMAIL_OR_PASSWORD' || code === 'USER_NOT_FOUND') {
    return { kind: 'invalid' };
  }
  return { kind: 'error' };
}

/** True when the browser already holds a valid admin session; false on any doubt. */
export async function hasSession(): Promise<boolean> {
  try {
    const res = await fetch(SESSION_PATH, { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) return false;
    const body: unknown = await res.json();
    return Boolean(body && typeof body === 'object' && 'session' in body && body.session);
  } catch {
    return false;
  }
}

/** Ends the session; true when the server confirmed it. */
export async function signOut(): Promise<boolean> {
  try {
    const res = await fetch(SIGN_OUT_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: '{}',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export type RequestResetResult =
  | { kind: 'sent' }
  | { kind: 'invalid-email' }
  | { kind: 'rate-limited'; retryAfterSeconds: number | null }
  | { kind: 'network' };

/**
 * Asks for a reset link. Better Auth answers 200 with the same body for a known and an unknown address
 * (dist/api/routes/password.mjs, requestPasswordReset). A 5xx (for example a mail server that is not set up)
 * is shown the same way, so the screen never tells an account from a non-account.
 */
export async function requestPasswordReset(email: string): Promise<RequestResetResult> {
  let res: Response;
  try {
    res = await fetch(REQUEST_RESET_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify({ email, redirectTo: RESET_PAGE_PATH }),
    });
  } catch {
    return { kind: 'network' };
  }
  if (res.ok || res.status >= 500) return { kind: 'sent' };
  if (res.status === 429) return { kind: 'rate-limited', retryAfterSeconds: readRetryAfter(res) };
  return { kind: 'invalid-email' };
}

export type ResetResult =
  | { kind: 'ok' }
  | { kind: 'invalid-token' }
  | { kind: 'too-short' }
  | { kind: 'too-long' }
  | { kind: 'rate-limited'; retryAfterSeconds: number | null }
  | { kind: 'network' }
  | { kind: 'error' };

/**
 * Sets the new password. Errors are 400 with code INVALID_TOKEN, USER_NOT_FOUND, PASSWORD_TOO_SHORT or
 * PASSWORD_TOO_LONG (dist/api/routes/password.mjs, resetPassword; codes in @better-auth/core error/codes.mjs).
 */
export async function resetPassword(token: string, newPassword: string): Promise<ResetResult> {
  let res: Response;
  try {
    res = await fetch(RESET_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify({ newPassword, token }),
    });
  } catch {
    return { kind: 'network' };
  }
  if (res.ok) return { kind: 'ok' };
  if (res.status === 429) return { kind: 'rate-limited', retryAfterSeconds: readRetryAfter(res) };
  const code = await readCode(res);
  if (code === 'INVALID_TOKEN' || code === 'TOKEN_EXPIRED' || code === 'USER_NOT_FOUND') {
    return { kind: 'invalid-token' };
  }
  if (code === 'PASSWORD_TOO_SHORT') return { kind: 'too-short' };
  if (code === 'PASSWORD_TOO_LONG') return { kind: 'too-long' };
  return { kind: 'error' };
}
