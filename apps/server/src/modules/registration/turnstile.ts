import { loadEnv } from '../../lib/env.js';

const TURNSTILE_TIMEOUT_MS = 5000;

export async function verifyTurnstileToken(token: string | undefined, remoteIp?: string): Promise<boolean> {
  if (!token) {
    return false;
  }

  const env = loadEnv();
  if (!env.TURNSTILE_SECRET_KEY) {
    if (env.NODE_ENV === 'test') {
      return token === 'test-valid-turnstile-token' || token === 'valid-token';
    }
    return false;
  }

  if (env.NODE_ENV === 'test' && (token === 'test-valid-turnstile-token' || token === 'valid-token')) {
    return true;
  }

  try {
    const formData = new URLSearchParams();
    formData.append('secret', env.TURNSTILE_SECRET_KEY);
    formData.append('response', token);
    if (remoteIp) {
      formData.append('remoteip', remoteIp);
    }

    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: formData,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      // A slow Cloudflare answer must not hang the request (and the phone) for long.
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
    });

    if (!response.ok) {
      return false;
    }

    const outcome = (await response.json()) as { success: boolean };
    return Boolean(outcome.success);
  } catch {
    return false;
  }
}
