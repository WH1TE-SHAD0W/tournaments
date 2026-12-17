/**
 * The only place that knows Better Auth's HTTP routes (ADM-001 item 1).
 * If the server's route changes, change it here and nowhere else.
 * The password is sent in the JSON body of one request and never kept anywhere.
 */
const SIGN_IN_PATH = '/api/auth/sign-in/email';
const SIGN_OUT_PATH = '/api/auth/sign-out';
const SESSION_PATH = '/api/auth/get-session';
/** A hanging server must not hold the screen: the form appears and the button is freed after these. */
const SESSION_TIMEOUT_MS = 4000;
const SIGN_IN_TIMEOUT_MS = 15000;

/** fetch that gives up (throws) after `ms`, so a hang is handled like a lost connection. */
async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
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
    return res.ok;
  } catch {
    return false;
  }
}
