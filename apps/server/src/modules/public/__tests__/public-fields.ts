import { expect } from 'vitest';
import type { ZodType } from 'zod';

/**
 * Words that must never appear in a key of a public response (PRV-001 AC2). Keys are split into
 * whole words (camelCase, snake_case, kebab-case) and plurals are folded, so `stage`, `pinned`,
 * `blocked` and `clock` pass while `minAge`, `ages`, `sexRule`, `phoneNumber`, `contactEmails`,
 * `parentConsent` and `refereeDeviceId` are refused. A referee's display name (`refereeName`) is allowed.
 */
export const FORBIDDEN_KEY_WORDS: readonly string[] = [
  'age', 'sex', 'gender', 'birth', 'birthday', 'phone', 'email', 'mail', 'contact', 'parent', 'consent',
  'token', 'hash', 'pin', 'key', 'secret', 'password', 'settings', 'device', 'lock', 'locked',
  // ADM-019 items 1 and 5, PRV-001 item 5: the club-player mark is admin-only; public answers carry only the
  // derived `ineligible` flag ("mimo postupu"), never `clubPlayer` or any other key naming the club.
  'club',
  // PRV-001 item 7: whether and when a player arrived (ADM-021) is for the organiser's console only.
  'arrived', 'arrival',
  // DET-009 item 2: nothing of the checks in the SSTZ register. `registerCheck` (yes or no, item 1) is allowed.
  'detection', 'detected', 'licence', 'license', 'verification', 'registry',
];

/** All-lowercase compounds that cannot be split into words (`stage` must still pass, so `age` is not a suffix rule). */
export const FORBIDDEN_KEY_COMPOUNDS: readonly string[] = [
  'playerage', 'minage', 'maxage', 'playersex', 'birthdate', 'birthyear', 'sexrule', 'phonenumber', 'contactemail',
  'parentconsent', 'personaltoken', 'tokenhash', 'registrationkey', 'refereepin', 'pinversion', 'lockedby', 'lockdevice',
  'clubplayer', 'arrivedat', 'arrivaltime',
  // ADM-022 item 5: the state Off / Klub / SSTZ is for the organiser's console only.
  'memberstate', 'memberstates',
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
  const words = keyWords(key);
  const candidates = words.flatMap((w) => [w, w.replace(/s$/, ''), w.replace(/es$/, '')]);
  const joined = words.join('');
  return candidates.some((w) => FORBIDDEN_KEY_WORDS.includes(w)) || FORBIDDEN_KEY_COMPOUNDS.includes(joined);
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

/** Zod types that hold no nested object, so they cannot hide a loose object. */
const LEAF_TYPES = new Set(['string', 'number', 'int', 'boolean', 'bigint', 'date', 'enum', 'literal', 'null', 'undefined', 'nan']);

/**
 * Problems in a zod schema that could let an unknown field through: every object that is not strict
 * (zod 4: strictObject has a `never` catchall), and every type this walker does not understand
 * (record, tuple, intersection, lazy, pipe, catch, any, ...), reported as `path<type>`.
 */
export function findLooseObjects(schema: ZodType, path = '$'): string[] {
  const def = (schema as unknown as { _zod: { def: ZodDefLike } })._zod.def;
  const type = def.type ?? 'unknown';
  if (LEAF_TYPES.has(type)) return [];
  switch (type) {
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
      return [`${path}<${type}>`];
  }
}

/**
 * Reusable PRV-001 AC2 check for every public endpoint: every object in the schema is strict, the
 * body matches the schema (an unknown field fails with `unrecognized_keys`), and no key in the body
 * is a private-data key.
 */
export function expectPublicResponse(body: unknown, schema: ZodType): void {
  expect(findLooseObjects(schema), 'public schema must use only strict objects and known types').toEqual([]);
  const parsed = schema.safeParse(body);
  expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues.map((i) => [i.code, i.path]))).toBe(true);
  expect(findForbiddenKeys(body)).toEqual([]);
}
