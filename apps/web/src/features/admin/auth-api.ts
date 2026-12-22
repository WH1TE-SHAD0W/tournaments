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
const SEND_VERIFICATION_PATH = '/api/auth/send-verification-email';
const SIGN_UP_PATH = '/api/auth/sign-up/email';
/**
 * Where the emailed verification link ends: GET /api/auth/verify-email redirects here, with no query on success
 * or ?error=<CODE> (TOKEN_EXPIRED, INVALID_TOKEN, USER_NOT_FOUND) on failure (dist/api/routes/email-verification.mjs).
 */
/*
 * The page is also opened without a marker (typed in, or from the sign-in refusal EMAIL_NOT_VERIFIED), so it must not
 * claim that the address is unverified: its heading is neutral.
 */
export const VERIFY_PAGE_PATH = '/admin/verify-email';
/** Our own marker in the callback: only a link that ended here without an error is a verified email. */
const VERIFY_CALLBACK = `${VERIFY_PAGE_PATH}?verified=true`;
/**
 * Where the verification link of a sign-up ends (ADM-009 item 1). The server accepts only a path without a query as
 * the sign-up's `callbackURL`, so this page is itself the marker: without `?error=` the email is verified.
 */
export const SIGN_UP_VERIFIED_PATH = '/admin/email-verified';
/** Where the emailed link lands; Better Auth appends ?token=... or ?error=INVALID_TOKEN. */
export const RESET_PAGE_PATH = '/admin/reset-password';

/**
 * Password length limits. Better Auth 1.7.30 (dist/context/create-context.mjs) defaults to 8 and 128 and compares
 * string length (dist/utils/password.mjs); the server of #697 sets the minimum to 12 (PASSWORD_TOO_SHORT under 12).
 * If the server config changes them, change them here too.
 */
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

/** A hanging server must not hold the screen: the form appears and the button is freed after these. */
const SESSION_TIMEOUT_MS = 4000;
const SIGN_IN_TIMEOUT_MS = 15000;
/** The guard waits longer: slow venue Wi-Fi must not look like a lost session. */
const GUARD_TIMEOUT_MS = 10000;

/**
 * fetch that gives up (throws) after `ms`. The timer also covers reading the body, so a server that sends headers
 * and then stalls cannot hang the screen. The body is returned as a ready Response.
 */
async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    return new Response(text === '' ? null : text, { status: res.status, statusText: res.statusText, headers: res.headers });
  } finally {
    clearTimeout(timer);
  }
}

/** Codes under which the server says the email or the password is not accepted (@better-auth/core error/codes.mjs). */
const CREDENTIAL_CODES = new Set([
  'INVALID_EMAIL_OR_PASSWORD',
  'USER_NOT_FOUND',
  'INVALID_EMAIL',
  'INVALID_PASSWORD',
  'PASSWORD_TOO_LONG',
  'PASSWORD_TOO_SHORT',
]);

export type SignInResult =
  | { kind: 'ok' }
  | { kind: 'invalid' }
  | { kind: 'not-verified' }
  | { kind: 'rate-limited'; retryAfterSeconds: number | null }
  /** 503 SERVER_BUSY: the server's queue for sign-in tries is full; not a lock, the next try may work. */
  | { kind: 'busy'; retryAfterSeconds: number | null }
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

/**
 * Sends the credentials; maps the server's answer to one result kind. The answer is decided by its code, not by
 * the status alone: a 401 FAILED_TO_CREATE_SESSION is the server's fault. A 2xx counts only when get-session
 * then confirms a session (a proxy's HTML page or a refused cookie also answers 2xx).
 */
export async function signInWithEmail(email: string, password: string): Promise<SignInResult> {
  let res: Response;
  try {
    res = await fetchWithTimeout(
      SIGN_IN_PATH,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ email, password }),
      },
      SIGN_IN_TIMEOUT_MS,
    );
  } catch {
    return { kind: 'network' };
  }
  if (res.ok) return (await hasSession()) ? { kind: 'ok' } : { kind: 'error' };
  if (res.status === 429) return { kind: 'rate-limited', retryAfterSeconds: readRetryAfter(res) };
  const code = await readCode(res);
  if (res.status === 503 && code === 'SERVER_BUSY') return { kind: 'busy', retryAfterSeconds: readRetryAfter(res) };
  if (res.status === 403 && code === 'EMAIL_NOT_VERIFIED') return { kind: 'not-verified' };
  if (code !== null && CREDENTIAL_CODES.has(code)) return { kind: 'invalid' };
  return { kind: 'error' };
}

/** True when the browser already holds a valid admin session; false on any doubt. */
export async function hasSession(): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(SESSION_PATH, { credentials: 'same-origin', cache: 'no-store' }, SESSION_TIMEOUT_MS);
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
    const res = await fetchWithTimeout(
      SIGN_OUT_PATH,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: '{}',
      },
      SIGN_IN_TIMEOUT_MS,
    );
    // DSH-015 item 5, ADM-001: only the server's own answer is a sign-out (a page of the venue's Wi-Fi may answer 200 too)
    if (res.status !== 200) return false;
    const body = (await res.json().catch(() => null)) as { success?: unknown } | null;
    return body?.success === true;
  } catch {
    return false;
  }
}

export type RequestResetResult =
  | { kind: 'sent' }
  | { kind: 'invalid-email' }
  | { kind: 'already-verified' }
  | { kind: 'email-mismatch' }
  | { kind: 'rate-limited'; retryAfterSeconds: number | null }
  | { kind: 'server-error' }
  | { kind: 'network' };


/**
 * Maps a refused request-for-a-link by its code, not by the status class: INVALID_EMAIL (or a body that fails
 * validation) is a wrong entry; EMAIL_ALREADY_VERIFIED and EMAIL_MISMATCH have their own text; anything else
 * (403 INVALID_ORIGIN, INVALID_REDIRECT_URL, INVALID_CALLBACK_URL, an unknown code) is a server setting problem.
 */
async function classifyRefusedRequest(res: Response): Promise<RequestResetResult> {
  if (res.status === 429) return { kind: 'rate-limited', retryAfterSeconds: readRetryAfter(res) };
  if (res.status >= 500) return { kind: 'server-error' };
  const code = await readCode(res);
  if (code === 'EMAIL_ALREADY_VERIFIED') return { kind: 'already-verified' };
  if (code === 'EMAIL_MISMATCH') return { kind: 'email-mismatch' };
  if (code === 'INVALID_EMAIL' || code === 'VALIDATION_ERROR') return { kind: 'invalid-email' };
  return { kind: 'server-error' };
}

/**
 * Asks for a reset link. Better Auth answers 200 with the same body for a known and an unknown address
 * (dist/api/routes/password.mjs, requestPasswordReset; #697 sends the mail in the background and answers the same for
 * every address). So a 5xx says nothing about the address: it is shown as an error, never as success.
 */
export async function requestPasswordReset(email: string): Promise<RequestResetResult> {
  let res: Response;
  try {
    res = await fetchWithTimeout(
      REQUEST_RESET_PATH,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ email, redirectTo: RESET_PAGE_PATH }),
      },
      SIGN_IN_TIMEOUT_MS,
    );
  } catch {
    return { kind: 'network' };
  }
  if (res.ok) return { kind: 'sent' };
  return classifyRefusedRequest(res);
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
    res = await fetchWithTimeout(
      RESET_PATH,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ newPassword, token }),
      },
      SIGN_IN_TIMEOUT_MS,
    );
  } catch {
    return { kind: 'network' };
  }
  if (res.ok) {
    // A 2xx counts only with the library's {status: true}; a proxy's page must not look like a success.
    const body: unknown = await res.json().catch(() => null);
    return body && typeof body === 'object' && 'status' in body && body.status === true ? { kind: 'ok' } : { kind: 'error' };
  }
  if (res.status === 429) return { kind: 'rate-limited', retryAfterSeconds: readRetryAfter(res) };
  const code = await readCode(res);
  if (code === 'INVALID_TOKEN' || code === 'TOKEN_EXPIRED' || code === 'USER_NOT_FOUND') {
    return { kind: 'invalid-token' };
  }
  if (code === 'PASSWORD_TOO_SHORT') return { kind: 'too-short' };
  if (code === 'PASSWORD_TOO_LONG') return { kind: 'too-long' };
  return { kind: 'error' };
}

export type RequestVerificationResult = RequestResetResult;

/**
 * Asks for a new verification email. Better Auth answers {status:true} for any address when nobody is signed in
 * (dist/api/routes/email-verification.mjs, sendVerificationEmail, constant-time). The new link ends at `callbackURL`.
 */
export async function requestVerificationEmail(email: string): Promise<RequestVerificationResult> {
  let res: Response;
  try {
    res = await fetchWithTimeout(
      SEND_VERIFICATION_PATH,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ email, callbackURL: VERIFY_CALLBACK }),
      },
      SIGN_IN_TIMEOUT_MS,
    );
  } catch {
    return { kind: 'network' };
  }
  if (res.ok) return { kind: 'sent' };
  return classifyRefusedRequest(res);
}

/**
 * What the guard knows about the browser's session; `unreachable` is not the same as signed out. `pending` and
 * `rejected` are signed-in organiser accounts that a platform admin has not approved (ADM-009 items 2 and 7).
 */
export type SessionState = 'signed-in' | 'signed-out' | 'unreachable' | 'pending' | 'rejected';

/**
 * The account's approval as get-session gives it (`user.approvalStatus`). Only an explicit `pending` or `rejected`
 * holds the console back; the server refuses what such an account may not do in any case (`403`).
 */
function approvalState(user: unknown): SessionState {
  if (!user || typeof user !== 'object') return 'signed-in';
  const status = (user as Record<string, unknown>).approvalStatus;
  if (status === 'pending') return 'pending';
  if (status === 'rejected') return 'rejected';
  return 'signed-in';
}

/**
 * Asks get-session and tells "nobody is signed in" (200 null, or 401) from "cannot tell" (no answer, a timeout,
 * a 5xx, a page that is not JSON). Only the first is allowed to send the visitor to sign-in.
 */
export async function getSessionState(): Promise<SessionState> {
  let res: Response;
  try {
    res = await fetchWithTimeout(SESSION_PATH, { credentials: 'same-origin', cache: 'no-store' }, GUARD_TIMEOUT_MS);
  } catch {
    return 'unreachable';
  }
  if (res.status === 401) return 'signed-out';
  if (!res.ok) return 'unreachable';
  try {
    const body: unknown = await res.json();
    if (body === null) return 'signed-out';
    if (typeof body === 'object' && 'session' in body && body.session) {
      return approvalState('user' in body ? body.user : undefined);
    }
    return 'signed-out';
  } catch {
    return 'unreachable';
  }
}

/**
 * The signed-in admin's display name or email, only if get-session gives it (body {session, user:{name?, email?}}).
 * Returns null otherwise; nothing is stored.
 */
export async function getSessionUser(): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(SESSION_PATH, { credentials: 'same-origin', cache: 'no-store' }, SESSION_TIMEOUT_MS);
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (!body || typeof body !== 'object' || !('user' in body)) return null;
    const user = body.user;
    if (!user || typeof user !== 'object') return null;
    for (const key of ['name', 'email'] as const) {
      const value = (user as Record<string, unknown>)[key];
      if (typeof value === 'string' && value.trim() !== '') return value.trim();
    }
  } catch {
    // No name to show.
  }
  return null;
}

/** True only when get-session says the account is a platform admin (ADM-010); false on any doubt. */
export async function isPlatformAdmin(): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(SESSION_PATH, { credentials: 'same-origin', cache: 'no-store' }, SESSION_TIMEOUT_MS);
    if (!res.ok) return false;
    const body: unknown = await res.json();
    if (!body || typeof body !== 'object' || !('user' in body)) return false;
    const user = body.user;
    return Boolean(user && typeof user === 'object' && (user as Record<string, unknown>).role === 'platform_admin');
  } catch {
    return false;
  }
}

export type SignUpResult =
  | { kind: 'sent' }
  /** The server refused a field (VALIDATION_ERROR with `field`: email, password or name). */
  | { kind: 'invalid'; field: string | null }
  | { kind: 'rate-limited'; retryAfterSeconds: number | null }
  | { kind: 'network' }
  | { kind: 'error' };

/**
 * Creates an organiser account (ADM-009 item 1). The server answers the same `{status: true}` for a new email and for
 * one that already has an account (item 5), so the page shows the same "check your email" text for both. Over 10
 * sign-ups an hour from one address it answers `429` (item 3). The password is sent once and never kept.
 */
export async function signUpWithEmail(input: { name: string; email: string; password: string }): Promise<SignUpResult> {
  let res: Response;
  try {
    res = await fetchWithTimeout(
      SIGN_UP_PATH,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ ...input, callbackURL: SIGN_UP_VERIFIED_PATH }),
      },
      SIGN_IN_TIMEOUT_MS,
    );
  } catch {
    return { kind: 'network' };
  }
  if (res.ok) {
    const body: unknown = await res.json().catch(() => null);
    return body && typeof body === 'object' && 'status' in body && body.status === true ? { kind: 'sent' } : { kind: 'error' };
  }
  if (res.status === 429) return { kind: 'rate-limited', retryAfterSeconds: readRetryAfter(res) };
  if (res.status === 400) {
    let field: string | null = null;
    try {
      const body: unknown = await res.json();
      if (body && typeof body === 'object' && 'field' in body && typeof body.field === 'string') field = body.field;
    } catch {
      // No field named.
    }
    return { kind: 'invalid', field };
  }
  return { kind: 'error' };
}
