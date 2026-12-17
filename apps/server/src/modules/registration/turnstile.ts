import { loadEnv } from '../../lib/env.js';

const TURNSTILE_TIMEOUT_MS = 5000;

/** `valid`, `invalid` (a real refusal) or `unavailable` (Cloudflare unreachable, slow or erroring). */
export type TurnstileResult = 'valid' | 'invalid' | 'unavailable';

export type TurnstileFetch = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'json'>>;

export async function checkTurnstileToken(
  token: string | undefined,
  remoteIp?: string,
  fetchImpl: TurnstileFetch = fetch,
): Promise<TurnstileResult> {
  if (!token) {
    return 'invalid';
  }

  const env = loadEnv();
  if (!env.TURNSTILE_SECRET_KEY) {
    if (env.NODE_ENV === 'test') {
      return token === 'test-valid-turnstile-token' || token === 'valid-token' ? 'valid' : 'invalid';
    }
    return 'invalid';
  }

  if (env.NODE_ENV === 'test' && (token === 'test-valid-turnstile-token' || token === 'valid-token')) {
    return 'valid';
  }

  try {
    const formData = new URLSearchParams();
    formData.append('secret', env.TURNSTILE_SECRET_KEY);
    formData.append('response', token);
    if (remoteIp) {
      formData.append('remoteip', remoteIp);
    }

    const response = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: formData,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      // A slow Cloudflare answer must not hang the request (and the phone) for long.
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
    });

    if (!response.ok) {
      return 'unavailable';
    }

    const outcome = (await response.json()) as { success: boolean };
    return outcome.success ? 'valid' : 'invalid';
  } catch {
    return 'unavailable';
  }
}

/** True only for a valid token (a refusal and an unreachable service are both false). */
export async function verifyTurnstileToken(token: string | undefined, remoteIp?: string): Promise<boolean> {
  return (await checkTurnstileToken(token, remoteIp)) === 'valid';
}
