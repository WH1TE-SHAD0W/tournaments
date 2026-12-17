import { expect } from 'vitest';
import type { ZodType } from 'zod';

/**
 * Words that must never appear in a key of a public response (PRV-001 AC2). Keys are split into
 * whole words (camelCase, snake_case, kebab-case), so `stage`, `pinned`, `blocked` and `clock` pass
 * while `minAge`, `playerAge`, `sexRule`, `phoneNumber`, `contactEmail`, `parentConsent` and
 * `refereeDeviceId` are refused. A referee's display name (`refereeName`) is allowed.
 */
export const FORBIDDEN_KEY_WORDS: readonly string[] = [
  'age', 'sex', 'gender', 'birth', 'phone', 'email', 'mail', 'contact', 'parent', 'consent',
  'token', 'hash', 'pin', 'key', 'secret', 'password', 'settings', 'device', 'lock',
];

export function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length > 0)
    .map((w) => w.toLowerCase());
}

export function isForbiddenPublicKey(key: string): boolean {
  return keyWords(key).some((w) => FORBIDDEN_KEY_WORDS.includes(w));
}

/** Paths of every key in the body (any depth, arrays included) that is a forbidden private-data key. */
export function findForbiddenKeys(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => findForbiddenKeys(item, `${path}[]`));
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) => [
      ...(isForbiddenPublicKey(key) ? [`${path}.${key}`] : []),
      ...findForbiddenKeys(child, `${path}.${key}`),
    ]);
  }
  return [];
}

interface ZodDefLike {
  type?: string;
  shape?: Record<string, ZodType>;
  catchall?: ZodType;
  element?: ZodType;
  innerType?: ZodType;
  options?: ZodType[];
}

/** Paths of every object in a zod schema that is not strict (zod 4: strictObject has a `never` catchall). */
export function findLooseObjects(schema: ZodType, path = '$'): string[] {
  const def = (schema as unknown as { _zod: { def: ZodDefLike } })._zod.def;
  switch (def.type) {
    case 'object': {
      const strict = def.catchall !== undefined && (def.catchall as unknown as { _zod: { def: ZodDefLike } })._zod.def.type === 'never';
      const own = strict ? [] : [path];
      return [...own, ...Object.entries(def.shape ?? {}).flatMap(([k, child]) => findLooseObjects(child, `${path}.${k}`))];
    }
    case 'array':
      return findLooseObjects(def.element as ZodType, `${path}[]`);
    case 'optional':
    case 'nullable':
    case 'readonly':
    case 'default':
      return findLooseObjects(def.innerType as ZodType, path);
    case 'union':
      return (def.options ?? []).flatMap((o, i) => findLooseObjects(o, `${path}|${i}`));
    default:
      return [];
  }
}

/**
 * Reusable PRV-001 AC2 check for every public endpoint: every object in the schema is strict, the
 * body matches the schema (an unknown field fails with `unrecognized_keys`), and no key in the body
 * is a private-data key.
 */
export function expectPublicResponse(body: unknown, schema: ZodType): void {
  expect(findLooseObjects(schema), 'public schema objects must be z.strictObject').toEqual([]);
  const parsed = schema.safeParse(body);
  expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues.map((i) => [i.code, i.path]))).toBe(true);
  expect(findForbiddenKeys(body)).toEqual([]);
}
