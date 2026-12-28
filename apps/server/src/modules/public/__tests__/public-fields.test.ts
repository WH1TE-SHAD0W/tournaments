import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { findForbiddenKeys, findLooseObjects, isForbiddenPublicKey, expectPublicResponse } from './public-fields.js';
import { publicTournamentSchema } from '../schemas.js';

const MUST_PASS = ['id', 'name', 'date', 'venue', 'stage', 'divisions', 'pinned', 'blocked', 'clock', 'refereeName', 'referee_name', 'tableLabel', 'setsWonA', 'startedAt'];
const MUST_REFUSE = [
  'ages', 'tokens', 'emails', 'playerage', 'birthday', 'lockedBy', 'locked_by', 'hashes', 'phones',
  'age', 'minAge', 'maxAge', 'playerAge', 'sex', 'sexRule', 'gender', 'birthYear', 'birth_date', 'phone', 'phoneNumber',
  'email', 'contactEmail', 'parentConsent', 'personalToken', 'personalTokenEncrypted', 'personal_token_encrypted', 'tokenHash', 'registrationKey', 'refereePin', 'pinVersion',
  'refereeDeviceId', 'lock_device_id', 'lockExpiry', 'settings', 'password', 'secret',
  // ADM-019 items 1 and 5 (PRV-001 item 5): no public endpoint returns the club-player mark.
  'clubPlayer', 'club_player', 'clubPlayers', 'club',
  // PRV-001 item 7: attendance is for the organiser's console only.
  'arrivedAt', 'arrived_at', 'arrived', 'arrivals', 'arrivalTime', 'arrivedat',
];

describe('PRV-001 AC2: the public field check', () => {
  it('PRV-001 AC2: allowed keys pass (including pinned, blocked, clock, stage and the referee display name)', () => {
    for (const key of MUST_PASS) expect(isForbiddenPublicKey(key), key).toBe(false);
  });

  it('PRV-001 AC2: private keys are refused as whole words in camelCase and snake_case', () => {
    for (const key of MUST_REFUSE) expect(isForbiddenPublicKey(key), key).toBe(true);
  });

  it('ADM-022 AC5: the state Off / Klub / SSTZ is refused in every public answer', () => {
    for (const key of ['memberState', 'member_state', 'memberstate', 'memberStates']) expect(isForbiddenPublicKey(key), key).toBe(true);
    expect(findForbiddenKeys({ players: [{ name: 'Peter Novák', memberState: 'sstz' }] })).toEqual(['$.players[].memberState']);
  });

  it('PRV-001 AC2: a loose nested schema is caught by the strictness check, and the key filter alone catches a leaked field the loose schema accepts', () => {
    const loose = z.strictObject({ name: z.string(), divisions: z.array(z.object({ id: z.string() })) });
    expect(findLooseObjects(loose)).toEqual(['$.divisions[]']);
    expect(findLooseObjects(publicTournamentSchema)).toEqual([]);

    const body = { name: 'x', divisions: [{ id: 'd', playerAge: 12 }] };
    expect(loose.safeParse(body).success).toBe(true); // the loose schema lets the leak through
    expect(findForbiddenKeys(body)).toEqual(['$.divisions[].playerAge']);
    expect(() => expectPublicResponse(body, loose)).toThrow();
  });

  it('PRV-001 AC2: a strict schema that declares a private key (minAge) is refused by the key filter alone', () => {
    const strictButPrivate = z.strictObject({ name: z.string(), minAge: z.number() });
    expect(findLooseObjects(strictButPrivate)).toEqual([]);
    const body = { name: 'Ján Mrkvička', minAge: 18 };
    expect(strictButPrivate.safeParse(body).success).toBe(true);
    expect(findForbiddenKeys(body)).toEqual(['$.minAge']);
    expect(() => expectPublicResponse(body, strictButPrivate)).toThrow();
  });

  it('PRV-001 AC2: schema types the walker does not understand are reported, not passed silently', () => {
    const inner = z.strictObject({ a: z.string() });
    const cases: Record<string, z.ZodType> = {
      record: z.record(z.string(), z.string()),
      tuple: z.tuple([z.string()]),
      intersection: z.intersection(inner, inner),
      lazy: z.lazy(() => inner),
      pipe: z.string().transform((v) => v),
      catch: z.string().catch('x'),
      any: z.any(),
    };
    for (const [name, schema] of Object.entries(cases)) {
      const found = findLooseObjects(z.strictObject({ field: schema }));
      expect(found.length, name).toBeGreaterThan(0);
    }
  });
});
