import type { Logger } from '../../lib/logger.js';
import { RegisterError, type RegisterFailure } from './register.js';

/** DET-003 item 7: a request ends after 10 seconds and an answer over 2 MB is refused. */
export const REGISTER_TIMEOUT_MS = 10_000;
export const REGISTER_MAX_BYTES = 2 * 1024 * 1024;

/** DET-003 item 5: the app says what it is, without a person's name or address, and does not pose as a browser. */
export const REGISTER_USER_AGENT = 'Choppa/1.0 (table tennis tournament app)';

export interface RegisterResponse {
  status: number;
  headers: Headers;
  text: string;
  size: number;
}

export interface RegisterHttpOptions {
  logger: Pick<Logger, 'warn'>;
  /** Waits for this request's turn: the pace of DET-003 item 1 belongs to the queue (#1659). */
  beforeRequest?: () => Promise<void>;
  /** Called when a request has ended, whatever came of it. */
  afterRequest?: () => void;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

/** `Retry-After` in milliseconds: a number of seconds or a date; null when it is missing or cannot be read. */
export function retryAfterMs(header: string | null, now: number): number | null {
  const value = header?.trim() ?? '';
  if (/^\d{1,9}$/.test(value)) return Number(value) * 1000;
  // Only a full HTTP date: `Date.parse` alone also reads things like "-5" as a year.
  const date = /^[A-Z][a-z]{2}, .+ GMT$/.test(value) ? Date.parse(value) : Number.NaN;
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

function failureOf(status: number): RegisterFailure | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401 || status === 419) return 'SESSION_EXPIRED';
  if (status === 429) return 'RATE_LIMITED';
  if (status >= 500) return 'UNAVAILABLE';
  return 'REFUSED'; // 403 and the like, and every redirect: none is followed
}

/** Reads at most `REGISTER_MAX_BYTES`; null when there is more, and the rest is not downloaded. */
async function readLimited(response: Response): Promise<{ text: string; size: number } | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > REGISTER_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return { text: Buffer.concat(chunks).toString('utf8'), size };
}

export interface RegisterHttp {
  /** One request. Anything but a 2xx answer within the limits is logged and thrown as a `RegisterError`. */
  request(url: string, init: { method: 'GET' | 'POST'; headers?: Record<string, string>; body?: string }): Promise<RegisterResponse>;
  /** Logs and returns the error for an answer that arrived but cannot be read (DET-005 item 2). */
  formatChanged(response: Pick<RegisterResponse, 'status' | 'size'>): RegisterError;
}

/**
 * The only way to the register (DET-003 items 5, 7 and 8). Each failed request writes one line with the status, the size
 * of the answer and one reason; never the address, the searched word or a part of the answer, which can hold names.
 */
export function createRegisterHttp(options: RegisterHttpOptions): RegisterHttp {
  const { logger, beforeRequest, afterRequest, fetch: send = fetch, now = Date.now, timeoutMs = REGISTER_TIMEOUT_MS } = options;
  const failed = (reason: RegisterFailure, status: number | null, size: number | null, wait: number | null = null) => {
    logger.warn('register request failed', { reason, status, size });
    return new RegisterError(reason, wait);
  };
  return {
    async request(url, init) {
      await beforeRequest?.();
      const signal = AbortSignal.timeout(timeoutMs);
      let status: number | null = null;
      try {
        const response = await send(url, {
          ...init,
          headers: { ...init.headers, 'User-Agent': REGISTER_USER_AGENT },
          redirect: 'manual',
          signal,
        });
        status = response.status;
        const reason = failureOf(status);
        if (reason !== null) {
          // The status and the wait are known: a body that stalls or breaks off must not turn them into a timeout.
          const refused = await readLimited(response).catch(() => null);
          throw failed(reason, status, refused?.size ?? null, retryAfterMs(response.headers.get('retry-after'), now()));
        }
        const body = await readLimited(response);
        if (body === null) throw failed('FORMAT_CHANGED', status, null);
        return { status, headers: response.headers, ...body };
      } catch (err) {
        if (err instanceof RegisterError) throw err;
        // A lost connection or the time limit. The error itself is dropped: its message can quote the address.
        throw failed(signal.aborted ? 'TIMEOUT' : 'UNAVAILABLE', status, null);
      } finally {
        afterRequest?.();
      }
    },
    formatChanged: ({ status, size }) => failed('FORMAT_CHANGED', status, size),
  };
}
