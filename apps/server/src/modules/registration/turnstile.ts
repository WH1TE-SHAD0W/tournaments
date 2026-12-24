import { errorClass, errorCode } from '../../lib/error-info.js';
import { loadEnv } from '../../lib/env.js';
import { createLogger, type Logger } from '../../lib/logger.js';

/** Cloudflare's `error-codes` that mean the check itself is broken (our secret, their side), not that a visitor failed it. */
const BROKEN_CHECK = new Set(['missing-input-secret', 'invalid-input-secret', 'internal-error']);

/** The longest a registration waits for Cloudflare's answer (#1558). */
export const TURNSTILE_TIMEOUT_MS = 5000;

/**
 * Whether Cloudflare accepts the token. Every `false` for a token that was sent writes one line (#1542), so an outage
 * (`turnstile_unreachable`, `turnstile_bad_status`, `turnstile_broken`,
 * `turnstile_timeout`: warnings) does not look like visitors failing
 * the check (`turnstile_refused`). Never the token, the address or the secret.
 */
export async function verifyTurnstileToken(
  token: string | undefined,
  remoteIp?: string,
  logger: Logger = createLogger(),
): Promise<boolean> {
  if (!token) {
    return false;
  }

  const env = loadEnv();
  if (!env.TURNSTILE_SECRET_KEY) {
    if (env.NODE_ENV === 'test') {
      return token === 'test-valid-turnstile-token' || token === 'valid-token';
    }
    logger.warn('turnstile is not configured', { code: 'turnstile_not_configured' });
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
      // Also covers reading the answer's body.
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });

    if (!response.ok) {
      logger.warn('turnstile check failed', { code: 'turnstile_bad_status', status: response.status });
      return false;
    }

    const outcome = (await response.json()) as { success: boolean; 'error-codes'?: unknown };
    if (outcome.success) return true;
    const reasons = Array.isArray(outcome['error-codes']) ? outcome['error-codes'] : [];
    if (reasons.some((reason) => typeof reason === 'string' && BROKEN_CHECK.has(reason))) {
      logger.warn('turnstile check failed', { code: 'turnstile_broken' });
    } else {
      logger.info('turnstile refused a token', { code: 'turnstile_refused' });
    }
    return false;
  } catch (err) {
    const timedOut = (err as { name?: unknown } | null)?.name === 'TimeoutError';
    logger.warn('turnstile check failed', {
      code: timedOut ? 'turnstile_timeout' : 'turnstile_unreachable',
      ...(timedOut ? {} : { reason: errorCode(err) ?? errorClass(err) }),
    });
    return false;
  }
}
