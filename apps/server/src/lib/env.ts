import { randomBytes } from 'node:crypto';
import { z } from 'zod';

function isPostgresUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'postgres:' || url.protocol === 'postgresql:') && url.hostname.length > 0
    );
  } catch {
    return false;
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0;
  } catch {
    return false;
  }
}

function isHttpOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname.length > 0 &&
      url.pathname === '/' &&
      url.search === '' &&
      url.hash === ''
    );
  } catch {
    return false;
  }
}

function isSentryDsn(value: string): boolean {
  if (!isHttpUrl(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.pathname.length > 1;
  } catch {
    return false;
  }
}

/**
 * Compose passes an unset optional setting as empty text (`${NAME:-}`), so an
 * empty or whitespace-only value counts as absent (PLT-008 AC2). Required
 * settings do not use this and stay refused when empty.
 */
function emptyAsAbsent(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

/**
 * PLT-013: the key that encrypts the stored PIN copies, as 64 hex characters or base64 of exactly 32 bytes
 * (`openssl rand -base64 32`). Returns null for anything else; the value itself is never in a message.
 */
export function decodePinEncryptionKey(value: string): Buffer | null {
  const text = value.trim();
  if (/^[0-9a-fA-F]{64}$/.test(text)) return Buffer.from(text, 'hex');
  if (/^[A-Za-z0-9+/_-]{43}={0,1}$/.test(text)) {
    const bytes = Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    return bytes.length === 32 ? bytes : null;
  }
  return null;
}

function optionalSetting<T extends z.ZodType>(schema: T) {
  return z.preprocess(emptyAsAbsent, schema.optional());
}

const portSchema = z
  .union([z.number(), z.string()])
  .optional()
  .transform((value, ctx) => {
    if (value === undefined) {
      return 3000;
    }
    if (typeof value === 'number') {
      return value;
    }
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      ctx.addIssue({
        code: 'invalid_type',
        expected: 'number',
      });
      return z.NEVER;
    }
    return Number(trimmed);
  })
  .pipe(z.number().int().min(1).max(65535));

/** Minimum length of an admin password from the environment (ADM-001 AC3); also Better Auth's limit. */
export const ADMIN_PASSWORD_MIN_LENGTH = 12;
/** Better Auth refuses longer passwords; a longer value would never sign in, so it stops the start. */
export const ADMIN_PASSWORD_MAX_LENGTH = 128;

/** PLT-004 AC1: attempts per address per 10 minutes; empty is absent (600); 0, text and decimals are refused. */
export const registrationRateLimitSchema = z.preprocess(emptyAsAbsent, z.coerce.number().int().min(1).default(600));

/**
 * PLT-004 item 4: organiser sign-ups per address per hour (SIGNUP_RATE_LIMIT); empty is absent (10); 0, text
 * and decimals are refused. Read by the auth routes when they are built, not part of `envSchema` until the
 * Compose files pass the variable on (infrastructure, its own issue).
 */
export const signUpRateLimitSchema = z.preprocess(emptyAsAbsent, z.coerce.number().int().min(1).default(10));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: portSchema,
  DATABASE_URL: z.string().trim().min(1).refine(isPostgresUrl),
  APP_ORIGIN: optionalSetting(z.string().trim().min(1).refine(isHttpOrigin)),
  // Not treated as absent when empty: an empty signing secret must stop the server,
  // not fall back to a built-in one.
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  REFEREE_COOKIE_SECRET: z.string().min(32).optional(),
  /** PLT-013: encrypts the referee PIN copy (ADM-004); required in production, 32 bytes. */
  PIN_ENCRYPTION_KEY: optionalSetting(z.string().refine((value) => decodePinEncryptionKey(value) !== null)),
  TURNSTILE_SITE_KEY: optionalSetting(z.string().trim().min(1)),
  TURNSTILE_SECRET_KEY: optionalSetting(z.string().trim().min(1)),
  SMTP_HOST: optionalSetting(z.string().trim().min(1)),
  SMTP_PORT: optionalSetting(z.coerce.number().int().min(1).max(65535)),
  SMTP_USER: optionalSetting(z.string().trim().min(1)),
  SMTP_PASS: optionalSetting(z.string().trim().min(1)),
  SMTP_FROM: optionalSetting(z.string().trim().min(1)),
  SENTRY_DSN: optionalSetting(z.string().trim().min(1).refine(isSentryDsn)),
  /** Registration attempts per address per 10 minutes (PLT-004 AC1). An empty value counts as absent. */
  REGISTRATION_RATE_LIMIT: registrationRateLimitSchema,
  ADMIN_1_EMAIL: optionalSetting(z.string().trim().email()),
  ADMIN_1_PASSWORD: optionalSetting(z.string().min(ADMIN_PASSWORD_MIN_LENGTH).max(ADMIN_PASSWORD_MAX_LENGTH)),
  ADMIN_1_NAME: optionalSetting(z.string().trim()),
  ADMIN_2_EMAIL: optionalSetting(z.string().trim().email()),
  ADMIN_2_PASSWORD: optionalSetting(z.string().min(ADMIN_PASSWORD_MIN_LENGTH).max(ADMIN_PASSWORD_MAX_LENGTH)),
  ADMIN_2_NAME: optionalSetting(z.string().trim()),
}).superRefine((env, ctx) => {
  // In production the signing secrets are required: there is no built-in fallback (SCO-001, PLT-008 AC4).
  if (env.NODE_ENV === 'production') {
    for (const name of ['BETTER_AUTH_SECRET', 'REFEREE_COOKIE_SECRET', 'PIN_ENCRYPTION_KEY'] as const) {
      if (env[name] === undefined) {
        ctx.addIssue({ code: 'custom', path: [name], message: 'required' });
      }
    }
  }
  // The two secrets must differ, so that one cookie type cannot stand in for the other.
  if (
    env.BETTER_AUTH_SECRET !== undefined &&
    env.BETTER_AUTH_SECRET === env.REFEREE_COOKIE_SECRET
  ) {
    ctx.addIssue({ code: 'custom', path: ['REFEREE_COOKIE_SECRET'], message: 'must differ' });
  }
});

export type ServerEnv = z.infer<typeof envSchema>;

const R2_NAMES = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'] as const;

/**
 * ADM-017 item 2: the private Cloudflare R2 bucket of uploaded files; all four or none (then R2 is off). Like
 * `signUpRateLimitSchema`, not part of `envSchema` until the Compose files pass the variables on (#1130); the server
 * checks it at start-up with `parseR2Env`. A partial set would fail only at the first upload, so it stops the start
 * and names the missing variables, never a value. `R2_JURISDICTION=eu` selects the EU endpoint of an EU bucket.
 */
export const r2EnvSchema = z
  .object({
    R2_ACCOUNT_ID: optionalSetting(z.string().trim().regex(/^[0-9a-f]{32}$/)),
    R2_ACCESS_KEY_ID: optionalSetting(z.string().trim().min(1)),
    R2_SECRET_ACCESS_KEY: optionalSetting(z.string().trim().min(1)),
    R2_BUCKET: optionalSetting(z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)),
    // A bucket created in a jurisdiction is reachable only at `<account>.<jurisdiction>.r2.cloudflarestorage.com`.
    // Optional and outside the all-or-none set: empty means the default endpoint. Only `eu` is accepted.
    R2_JURISDICTION: optionalSetting(z.string().trim().toLowerCase().pipe(z.enum(['eu']))),
  })
  .superRefine((env, ctx) => {
    const set = R2_NAMES.filter((name) => env[name] !== undefined);
    if (set.length > 0 && set.length < R2_NAMES.length) {
      for (const name of R2_NAMES) {
        if (env[name] === undefined) ctx.addIssue({ code: 'custom', path: [name], message: 'required' });
      }
    }
  });

export type R2Env = z.infer<typeof r2EnvSchema>;

export interface EnvValidationIssue {
  variable: string;
  code: string;
}

/**
 * Raised when server environment validation fails.
 * Exposes only variable names and Zod issue codes — never raw values (PLT-008 AC4).
 */
export class EnvValidationError extends Error {
  readonly issues: ReadonlyArray<EnvValidationIssue>;

  constructor(issues: ReadonlyArray<EnvValidationIssue>) {
    const summary = issues.map((i) => `${i.variable} (${i.code})`).join(', ');
    super(`Invalid server environment configuration: ${summary}`);
    this.name = 'EnvValidationError';
    this.issues = issues;
  }
}

export function parseEnv(rawEnv: NodeJS.ProcessEnv = process.env): ServerEnv {
  const result = envSchema.safeParse(rawEnv);
  if (result.success) {
    return result.data;
  }

  const seen = new Set<string>();
  const issues: EnvValidationIssue[] = [];
  for (const issue of result.error.issues) {
    const variable = issue.path.length > 0 ? String(issue.path[0]) : 'ENVIRONMENT';
    const dedupeKey = `${variable}:${issue.code}`;
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      issues.push({ variable, code: issue.code });
    }
  }

  throw new EnvValidationError(issues);
}

/** ADM-017 item 2: the R2 settings, or EnvValidationError naming the variables (never a value). */
export function parseR2Env(rawEnv: NodeJS.ProcessEnv = process.env): R2Env {
  const result = r2EnvSchema.safeParse(rawEnv);
  if (result.success) return result.data;
  const seen = new Set<string>();
  const issues: EnvValidationIssue[] = [];
  for (const issue of result.error.issues) {
    const variable = issue.path.length > 0 ? String(issue.path[0]) : 'ENVIRONMENT';
    if (!seen.has(variable)) {
      seen.add(variable);
      issues.push({ variable, code: issue.code });
    }
  }
  throw new EnvValidationError(issues);
}

export function loadEnv(): ServerEnv {
  return parseEnv(process.env);
}

let developmentRefereeSecret: string | undefined;

/**
 * The secret that signs referee session cookies (SCO-001). Read from
 * `REFEREE_COOKIE_SECRET` when called, never at import time. There is no
 * built-in value: in production a missing or short secret throws an error that
 * names the variable; in development and tests, when it is not set, a random
 * secret is made once per process (sessions then end on restart).
 */
export function getRefereeCookieSecret(rawEnv: NodeJS.ProcessEnv = process.env): string {
  const value = rawEnv.REFEREE_COOKIE_SECRET;
  if (value !== undefined && value.trim() !== '') {
    if (value.length < 32) {
      throw new EnvValidationError([{ variable: 'REFEREE_COOKIE_SECRET', code: 'too_small' }]);
    }
    return value;
  }
  if (rawEnv.NODE_ENV === 'production') {
    throw new EnvValidationError([{ variable: 'REFEREE_COOKIE_SECRET', code: 'custom' }]);
  }
  developmentRefereeSecret ??= randomBytes(32).toString('hex');
  return developmentRefereeSecret;
}

/**
 * The fixed key of development and tests (PLT-013 item 2). It is public and only ever used outside production, so a
 * PIN copy written on a developer's machine survives a restart; production refuses to start without its own key.
 */
const NON_PRODUCTION_PIN_KEY = Buffer.from('6e6f6e2d70726f64756374696f6e2050494e20636f7079206b65792030303031', 'hex');

/**
 * The 32-byte key of the stored PIN copies (PLT-013), read from `PIN_ENCRYPTION_KEY` when called, never at import
 * time. In production a missing or malformed key throws an error that names the variable and never the value; in
 * development and tests, when it is not set, the fixed non-production key is used.
 */
export function getPinEncryptionKey(rawEnv: NodeJS.ProcessEnv = process.env): Buffer {
  const value = rawEnv.PIN_ENCRYPTION_KEY;
  if (value !== undefined && value.trim() !== '') {
    const key = decodePinEncryptionKey(value);
    if (!key) throw new EnvValidationError([{ variable: 'PIN_ENCRYPTION_KEY', code: 'custom' }]);
    return key;
  }
  if (rawEnv.NODE_ENV === 'production') {
    throw new EnvValidationError([{ variable: 'PIN_ENCRYPTION_KEY', code: 'custom' }]);
  }
  return NON_PRODUCTION_PIN_KEY;
}
