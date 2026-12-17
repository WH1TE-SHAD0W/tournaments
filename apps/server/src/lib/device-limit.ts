import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { serialize } from 'hono/utils/cookie';
import type { Db } from './db.js';
import type { Logger } from './logger.js';
import { rateLimits } from '../modules/rate-limit/schema.js';
import { createRateLimitService } from '../modules/rate-limit/service.js';

/** A counting gate: `acquire` waits for a permit, in order, up to a deadline, and refuses when too many wait. */
export class Gate {
  private free: number;
  private readonly waiters: Array<() => void> = [];

  constructor(
    permits: number,
    private readonly maxWaiting: number,
  ) {
    this.free = permits;
  }

  get waiting(): number {
    return this.waiters.length;
  }

  /** Resolves true with a permit, or false when the queue is full or `timeoutMs` passed. */
  acquire(timeoutMs: number): Promise<boolean> {
    if (this.free > 0) {
      this.free -= 1;
      return Promise.resolve(true);
    }
    if (this.waiters.length >= this.maxWaiting || timeoutMs <= 0) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      const grant = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        const index = this.waiters.indexOf(grant);
        if (index >= 0) {
          this.waiters.splice(index, 1);
        }
        resolve(false);
      }, timeoutMs);
      this.waiters.push(grant);
    });
  }

  release(): void {
    const next = this.waiters.shift();
    if (next) {
      next();
    } else {
      this.free += 1;
    }
  }
}

/**
 * Password checks of browsers without a device cookie that come from an address over its limit: at most 2 at
 * once in the whole server, because every check costs one scrypt on Node's 4 threads.
 */
const sharedCheckGate = new Gate(2, 50);

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/**
 * Limit for wrong secrets (an admin password, the referee PIN) that cannot lock anybody out
 * through a shared address, such as the venue Wi-Fi where everybody has one IP (decision on #708).
 *
 * - A browser that signed in successfully before carries a signed, HttpOnly, Secure, SameSite=Lax
 *   cookie with a random device id bound to that account. That browser has its own counter
 *   (`max` wrong tries per `windowMs`), and only that browser is ever refused.
 * - A browser without the cookie is never locked. Once its address has `addressMax` tries, such tries
 *   wait their turn: one at a time per address, each held 1.5 to 2 s (`slowDownMs` plus up to 0.5 s), and
 *   at most 2 password checks at once in the whole server. The queue has an upper size and a longest
 *   wait; over it the answer is 503 SERVER_BUSY with Retry-After. That is not a lock: the next try may
 *   work. Nothing waits while holding a database connection. One log line (with a count and no account)
 *   is written at the first excess and again at 100 and 1000.
 * - Every try is counted first with one atomic upsert, then the secret is checked, and the counter
 *   is cleared after a success. A correct secret always works for a browser without the cookie.
 * - Options let the referee PIN use it too: a phone-chosen id header as a second key, a cookie given
 *   at the first wrong answer, and an address counter over all tries (see `DeviceLimiterOptions`).
 */
export interface DeviceLimiterOptions {
  db: Db;
  /** Separates counters and cookies of different uses, e.g. `admin` or `referee`. */
  scope: string;
  /** Secret for signing the device cookie (BETTER_AUTH_SECRET or REFEREE_COOKIE_SECRET). */
  secret: string;
  /** The client's address (the same function the rest of the app uses). */
  clientAddress: (c: Context) => string;
  logger?: Pick<Logger, 'warn'>;
  max?: number;
  windowMs?: number;
  slowDownMs?: number;
  /** Longest time a try waits in the queue before it is answered with 503 (default 10 s). */
  maxWaitMs?: number;
  /** How many tries may wait for one address (default 20). */
  maxQueuePerAddress?: number;
  /** Gate for the password checks of queued tries; default one shared by the whole server. */
  checkGate?: Gate;
  /**
   * Name of a request header with an id the client chose (the phone's own device id). It is a
   * second key: its counter is kept and enforced like the cookie's. A client can change it at will,
   * so it only helps an honest phone; whoever drops it is treated as having no identity.
   */
  deviceHeader?: string;
  /** Tries per window before answers from one address are slowed (default `max`). */
  addressMax?: number;
  /** Count every try against the address, not only those without an identity (the PIN: many phones share one). */
  countAddressAlways?: boolean;
  /**
   * After a wrong answer from a browser without the cookie, give it one and count that try for it, so that
   * an honest first-time phone is held to `max` tries too.
   */
  issueCookieOnFailure?: boolean;
}

export interface DeviceAttempt {
  /** Set when this browser is over its own limit: answer 429 and do not check the secret. */
  refused?: { retryAfterSeconds: number };
  /** Set when the queue is full or too slow: answer 503 SERVER_BUSY with Retry-After and do not check the secret. */
  busy?: { retryAfterSeconds: number };
  /** Gives back the place in the queue. `finish` does it too; call this in a `finally` in case the check throws. */
  release(): void;
  /**
   * Call once with the answer of the secret check. After a success (status below 400) it clears
   * the counters and returns the answer with the device cookie set; after a failure it returns the
   * answer as is (with a new cookie when `issueCookieOnFailure` applies).
   */
  finish(response: Response): Promise<Response>;
}

export interface DeviceLimiter {
  /** `subject` identifies the account (an email address, or a constant for the PIN). */
  begin(c: Context, subject: string): Promise<DeviceAttempt>;
}

/**
 * Removes counters whose window ended more than a day ago (every window used by the app is
 * shorter). Cheap: one delete on the `window_start` index, run for about 1 in 100 attempts.
 */
export async function purgeOldRateLimits(db: Db): Promise<void> {
  await db.delete(rateLimits).where(lt(rateLimits.windowStart, new Date(Date.now() - 24 * 60 * 60 * 1000)));
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function createDeviceLimiter(options: DeviceLimiterOptions): DeviceLimiter {
  const { db, scope, secret, clientAddress, logger, deviceHeader } = options;
  const max = options.max ?? 10;
  const addressMax = options.addressMax ?? max;
  const windowMs = options.windowMs ?? 5 * 60 * 1000;
  const slowDownMs = options.slowDownMs ?? 1500;
  const maxWaitMs = options.maxWaitMs ?? 10_000;
  const maxQueuePerAddress = options.maxQueuePerAddress ?? 20;
  const checkGate = options.checkGate ?? sharedCheckGate;
  const service = createRateLimitService();
  const addressGates = new Map<string, Gate>();

  // The cookie is signed with a key derived from the secret, not with the secret itself.
  const cookieKey = createHmac('sha256', secret).update(`rally-device-cookie|${scope}`).digest();
  const sign = (subjectHash: string, id: string, proven: boolean) =>
    createHmac('sha256', cookieKey).update(`${subjectHash}|${id}|${proven ? 'p' : 'u'}`).digest('base64url');

  const cookieName = (subjectHash: string) => `rally-dev-${scope}-${subjectHash.slice(0, 12)}`;

  /**
   * The cookie is `<id>.<p|u>.<signature>`. `p` (proven) is only set after a correct secret; `u` is given at a
   * wrong answer (see `issueCookieOnFailure`) and counts the device but does not skip the queue, so that
   * guessers cannot collect cookies that let them past it.
   */
  function readDevice(c: Context, subjectHash: string): { id: string; proven: boolean } | undefined {
    const raw = getCookie(c, cookieName(subjectHash));
    if (!raw) {
      return undefined;
    }
    const [id, flag, signature] = raw.split('.');
    if (!id || !signature || (flag !== 'p' && flag !== 'u') || !/^[0-9a-f]{32}$/.test(id)) {
      return undefined;
    }
    const proven = flag === 'p';
    const expected = Buffer.from(sign(subjectHash, id, proven));
    const given = Buffer.from(signature);
    return given.length === expected.length && timingSafeEqual(given, expected) ? { id, proven } : undefined;
  }

  function readHeaderId(c: Context): string | undefined {
    const raw = deviceHeader ? c.req.header(deviceHeader)?.trim() : undefined;
    return raw && raw.length <= 100 ? raw : undefined;
  }

  function withCookie(response: Response, subjectHash: string, id: string, proven: boolean): Response {
    const copy = new Response(response.body, response);
    copy.headers.append(
      'Set-Cookie',
      serialize(cookieName(subjectHash), `${id}.${proven ? 'p' : 'u'}.${sign(subjectHash, id, proven)}`, {
        path: '/',
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
        maxAge: ONE_YEAR_SECONDS,
      }),
    );
    return copy;
  }

  async function clear(keys: string[]): Promise<void> {
    for (const key of keys) {
      await db.delete(rateLimits).where(eq(rateLimits.key, key));
    }
  }

  /**
   * Waits for this address's turn (one at a time), then for a place in the server-wide check gate, then for the
   * delay. Returns a function that gives both back, or undefined when the queue is full or too slow.
   * Nothing here holds a database connection.
   */
  async function enterQueue(address: string): Promise<(() => void) | undefined> {
    const deadline = Date.now() + maxWaitMs;
    let gate = addressGates.get(address);
    if (!gate) {
      gate = new Gate(1, maxQueuePerAddress);
      addressGates.set(address, gate);
    }
    const addressGate = gate;
    if (!(await addressGate.acquire(deadline - Date.now()))) {
      return undefined;
    }
    if (!(await checkGate.acquire(deadline - Date.now()))) {
      addressGate.release();
      return undefined;
    }
    await new Promise((resolve) => setTimeout(resolve, slowDownMs + Math.floor(Math.random() * 500)));
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      checkGate.release();
      addressGate.release();
      if (addressGate.waiting === 0 && addressGates.get(address) === addressGate) {
        addressGates.delete(address);
      }
    };
  }

  return {
    async begin(c, subject) {
      if (Math.random() < 0.01) {
        void purgeOldRateLimits(db).catch(() => undefined);
      }
      const subjectHash = sha256(subject);
      const device = readDevice(c, subjectHash);
      const cookieId = device?.id;
      const headerId = readHeaderId(c);
      const noop = () => undefined;

      // Count first (one atomic upsert per key), then the secret is checked by the caller.
      const deviceKeys: string[] = [];
      if (cookieId) deviceKeys.push(`dev:${scope}:${subjectHash}:${cookieId}`);
      if (headerId) deviceKeys.push(`dev:${scope}:${subjectHash}:h:${sha256(headerId)}`);
      let retryAfterSeconds = 0;
      for (const key of deviceKeys) {
        const result = await service.hit(db, key, max, windowMs);
        if (!result.allowed) {
          retryAfterSeconds = Math.max(retryAfterSeconds, result.retryAfterSeconds);
        }
      }
      if (retryAfterSeconds > 0) {
        return { refused: { retryAfterSeconds }, release: noop, finish: async (response) => response };
      }

      // The address: never a lock. Over its limit, tries without the device cookie wait in the queue.
      const address = clientAddress(c);
      const addressKey = `addr:${scope}:${subjectHash}:${address}`;
      let addressOver = false;
      let release: () => void = noop;
      // With an id the client chooses (the header), the address must be counted too, or a changing id would hide it.
      const countAlways = options.countAddressAlways === true || deviceHeader !== undefined;
      const countAddress = !device?.proven || countAlways;
      if (countAddress) {
        const result = await service.hit(db, addressKey, addressMax, windowMs);
        if (!result.allowed) {
          addressOver = true;
          if ([addressMax + 1, 100, 1000].includes(result.count)) {
            logger?.warn('Repeated wrong secrets from one address; answers are queued', { scope, count: result.count });
          }
          if (!device?.proven) {
            const left = await enterQueue(address);
            if (!left) {
              return { busy: { retryAfterSeconds: Math.ceil(slowDownMs / 1000) + 1 }, release: noop, finish: async (response) => response };
            }
            release = left;
          }
        }
      }

      return {
        release,
        async finish(response) {
          release();
          if (response.status < 400) {
            const keys = [...deviceKeys];
            if (!countAlways) keys.push(addressKey);
            await clear(keys);
            return withCookie(response, subjectHash, cookieId ?? randomBytes(16).toString('hex'), true);
          }
          // A wrong answer from a browser without the cookie: give it one and count this try for it,
          // unless the address is already over its limit (then nothing is stored per try).
          if (options.issueCookieOnFailure && !cookieId && !addressOver) {
            const id = randomBytes(16).toString('hex');
            await service.hit(db, `dev:${scope}:${subjectHash}:${id}`, max, windowMs);
            return withCookie(response, subjectHash, id, false);
          }
          return response;
        },
      };
    },
  };
}
