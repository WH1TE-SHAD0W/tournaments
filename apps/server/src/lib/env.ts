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

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: portSchema,
  DATABASE_URL: z.string().trim().min(1).refine(isPostgresUrl),
  APP_ORIGIN: optionalSetting(z.string().trim().min(1).refine(isHttpOrigin)),
  // Not treated as absent when empty: an empty signing secret must stop the server,
  // not fall back to a built-in one.
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  REFEREE_COOKIE_SECRET: z.string().min(32).optional(),
  TURNSTILE_SITE_KEY: optionalSetting(z.string().trim().min(1)),
  TURNSTILE_SECRET_KEY: optionalSetting(z.string().trim().min(1)),
  SMTP_HOST: optionalSetting(z.string().trim().min(1)),
  SMTP_PORT: optionalSetting(z.coerce.number().int().min(1).max(65535)),
  SMTP_USER: optionalSetting(z.string().trim().min(1)),
  SMTP_PASS: optionalSetting(z.string().trim().min(1)),
  SMTP_FROM: optionalSetting(z.string().trim().min(1)),
  SENTRY_DSN: optionalSetting(z.string().trim().min(1).refine(isSentryDsn)),
  ADMIN_1_EMAIL: optionalSetting(z.string().trim().email()),
  ADMIN_1_PASSWORD: optionalSetting(z.string().min(ADMIN_PASSWORD_MIN_LENGTH).max(ADMIN_PASSWORD_MAX_LENGTH)),
  ADMIN_1_NAME: optionalSetting(z.string().trim()),
  ADMIN_2_EMAIL: optionalSetting(z.string().trim().email()),
  ADMIN_2_PASSWORD: optionalSetting(z.string().min(ADMIN_PASSWORD_MIN_LENGTH).max(ADMIN_PASSWORD_MAX_LENGTH)),
  ADMIN_2_NAME: optionalSetting(z.string().trim()),
});

export type ServerEnv = z.infer<typeof envSchema>;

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

export function loadEnv(): ServerEnv {
  return parseEnv(process.env);
}
