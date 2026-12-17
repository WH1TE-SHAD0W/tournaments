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

/** An empty value (`ADMIN_1_EMAIL=` or Compose's `${VAR:-}`) counts as not set. */
const emptyAsUnset = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: portSchema,
  DATABASE_URL: z.string().trim().min(1).refine(isPostgresUrl),
  APP_ORIGIN: z.string().trim().min(1).refine(isHttpOrigin).optional(),
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  REFEREE_COOKIE_SECRET: z.string().min(32).optional(),
  TURNSTILE_SITE_KEY: z.string().trim().min(1).optional(),
  TURNSTILE_SECRET_KEY: z.string().trim().min(1).optional(),
  SMTP_HOST: z.string().trim().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  SMTP_USER: z.string().trim().min(1).optional(),
  SMTP_PASS: z.string().trim().min(1).optional(),
  SMTP_FROM: z.string().trim().min(1).optional(),
  SENTRY_DSN: z.string().trim().min(1).refine(isSentryDsn).optional(),
  ADMIN_1_EMAIL: z.preprocess(emptyAsUnset, z.string().trim().email().optional()),
  ADMIN_1_PASSWORD: z.preprocess(emptyAsUnset, z.string().min(ADMIN_PASSWORD_MIN_LENGTH).optional()),
  ADMIN_1_NAME: z.preprocess(emptyAsUnset, z.string().trim().optional()),
  ADMIN_2_EMAIL: z.preprocess(emptyAsUnset, z.string().trim().email().optional()),
  ADMIN_2_PASSWORD: z.preprocess(emptyAsUnset, z.string().min(ADMIN_PASSWORD_MIN_LENGTH).optional()),
  ADMIN_2_NAME: z.preprocess(emptyAsUnset, z.string().trim().optional()),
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
