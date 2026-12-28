import { z } from 'zod';
import { EnvValidationError } from '../../lib/env.js';
import { createFakeRegister, type PlayerRegister } from './register.js';
import type { RegisterHttpOptions } from './register-http.js';
import { createSstzRegister } from './sstz-register.js';

/** Compose passes an unset setting as empty text: empty or blank counts as absent (as in `lib/env.ts`). */
const emptyAsAbsent = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

/**
 * The register's settings in the server's `.env`, both optional (DET-001 Default, DET-002 item 3).
 * - `SSTZ_REGISTER=fake`: this server never contacts the SSTZ and looks players up among invented people, for staging and
 *   load tests. Any other value stops the start: a typing mistake must not send names to the real register.
 * - `SSTZ_CACHE_DAYS`: for how many days an answer is used again.
 */
export const registerEnvSchema = z.object({
  SSTZ_REGISTER: z.preprocess(emptyAsAbsent, z.string().trim().pipe(z.enum(['fake'])).optional()),
  SSTZ_CACHE_DAYS: z.preprocess(emptyAsAbsent, z.coerce.number().int().min(1).max(30).default(7)),
});
export type RegisterEnv = z.infer<typeof registerEnvSchema>;

/** The settings, or `EnvValidationError` naming the variable (never its value). */
export function parseRegisterEnv(rawEnv: NodeJS.ProcessEnv = process.env): RegisterEnv {
  const result = registerEnvSchema.safeParse(rawEnv);
  if (result.success) return result.data;
  throw new EnvValidationError(result.error.issues.map((issue) => ({ variable: String(issue.path[0] ?? 'ENVIRONMENT'), code: issue.code })));
}

/** Only a production server without `SSTZ_REGISTER=fake` asks the SSTZ; development, tests and CI never do (DET-001 item 6). */
export function usesRealRegister(env: RegisterEnv & { NODE_ENV: string }): boolean {
  return env.NODE_ENV === 'production' && env.SSTZ_REGISTER !== 'fake';
}

/** The register this server searches: the SSTZ's, or the fake one. Making it sends nothing. */
export function createRegisterFromEnv(env: RegisterEnv & { NODE_ENV: string }, options: RegisterHttpOptions): PlayerRegister {
  if (usesRealRegister(env)) return createSstzRegister(options);
  const fake = createFakeRegister();
  return {
    // The fake one takes its turns too, so the queue behaves the same.
    async search(query) {
      await options.beforeRequest?.();
      return fake.search(query).finally(() => options.afterRequest?.());
    },
  };
}
