import { expect } from 'vitest';
import type { ZodType } from 'zod';

/** Key names that must never appear anywhere in a public response (PRV-001 AC2), checked at any depth. */
const FORBIDDEN_KEY = /^(age|sex|phone|e-?mail|settings|secret|password)$|token|hash|pin|registrationkey|referee|device|lock/i;

function collectKeys(value: unknown, path: string, out: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item) => collectKeys(item, `${path}[]`, out));
  } else if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      out.push(`${path}.${key}`);
      collectKeys(child, `${path}.${key}`, out);
    }
  }
}

/**
 * Reusable PRV-001 AC2 check for every public endpoint: the body must match its strict public
 * schema (an unknown field fails with `unrecognized_keys`) and no key may look like private data.
 */
export function expectPublicResponse(body: unknown, schema: ZodType): void {
  const parsed = schema.safeParse(body);
  expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues.map((i) => [i.code, i.path]))).toBe(true);
  const keys: string[] = [];
  collectKeys(body, '$', keys);
  const forbidden = keys.filter((k) => FORBIDDEN_KEY.test(k.split('.').pop() ?? ''));
  expect(forbidden).toEqual([]);
}
