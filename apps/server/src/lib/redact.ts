const REDACTED = '[redacted]';
const REDACTED_EMAIL = '[redacted-email]';
const REDACTED_PHONE = '[redacted-phone]';

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/g;
const QUERY_SECRET_RE = /([?&](?:t|token|key|registrationKey|pin)=)[^&\s#]+/gi;
// Personal links (/p/, /r/), the emailed reset link (/api/auth/reset-password/<token>) and the
// registration confirmation link (/register/confirmation/<token>).
// Better Auth's verify-email link carries its token in the query string, which QUERY_SECRET_RE and
// the request logger (no query string) already cover.
const PATH_SECRET_RE = /(\/(?:p|r)\/|\/api\/auth\/reset-password\/|\/register\/confirmation\/)[^/?#\s]+/gi;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const SENSITIVE_KEYS = new Set([
  'name',
  'fullname',
  'firstname',
  'lastname',
  'refereename',
  'playername',
  'token',
  'key',
  'registrationkey',
  'pin',
  'refereepin',
  'password',
  'email',
  'phone',
  'cookie',
  'setcookie',
  'authorization',
  'query',
  'querystring',
  'age',
  'sex',
]);

const SENSITIVE_KEY_SUFFIX_RE =
  /(?:token|password|secret|cookie|authorization|apikey|registrationkey|refereepin)$/;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[-_]/g, '');
}

/** Return true when an object property name holds personal data or a secret. */
export function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  return SENSITIVE_KEYS.has(normalized) || SENSITIVE_KEY_SUFFIX_RE.test(normalized);
}

/** Mask personal identifiers and secrets in free text before it is logged. */
export function redact(input: string): string {
  const step1 = input
    .replace(PATH_SECRET_RE, `$1${REDACTED}`)
    .replace(QUERY_SECRET_RE, `$1${REDACTED}`)
    .replace(EMAIL_RE, REDACTED_EMAIL);

  const uuidRanges: Array<[number, number]> = [];
  for (const match of step1.matchAll(UUID_RE)) {
    if (match.index !== undefined) {
      uuidRanges.push([match.index, match.index + match[0].length]);
    }
  }

  return step1.replace(PHONE_RE, (match, offset: number) => {
    const end = offset + match.length;
    const insideUuid = uuidRanges.some(([uStart, uEnd]) => offset >= uStart && end <= uEnd);
    if (insideUuid || ISO_DATE_RE.test(match)) {
      return match;
    }
    return REDACTED_PHONE;
  });
}

/** Recursively mask sensitive keys and redact strings within an arbitrary value. */
export function redactValue(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (typeof value === 'string') {
    return redact(value);
  }
  if (
    value === null ||
    value === undefined ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redact(value.message),
      ...(value.stack ? { stack: redact(value.stack) } : {}),
    };
  }
  if (typeof value !== 'object') {
    return String(value);
  }
  if (seen.has(value)) {
    return '[circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (isSensitiveKey(key)) {
      out[key] = REDACTED;
    } else {
      out[key] = redactValue(entry, seen);
    }
  }
  return out;
}

/** Return a copy of an object with sensitive keys masked and strings redacted. */
export function redactObject(obj: Record<string, unknown>): Record<string, unknown> {
  return redactValue(obj) as Record<string, unknown>;
}
