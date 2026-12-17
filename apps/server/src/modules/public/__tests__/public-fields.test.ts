import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { findForbiddenKeys, findLooseObjects, isForbiddenPublicKey, expectPublicResponse } from './public-fields.js';
import { publicTournamentSchema } from '../schemas.js';

const MUST_PASS = ['id', 'name', 'date', 'venue', 'stage', 'divisions', 'pinned', 'blocked', 'clock', 'refereeName', 'referee_name', 'tableLabel', 'setsWonA', 'startedAt'];
const MUST_REFUSE = [
  'age', 'minAge', 'maxAge', 'playerAge', 'sex', 'sexRule', 'gender', 'birthYear', 'birth_date', 'phone', 'phoneNumber',
  'email', 'contactEmail', 'parentConsent', 'personalToken', 'tokenHash', 'registrationKey', 'refereePin', 'pinVersion',
  'refereeDeviceId', 'lock_device_id', 'lockExpiry', 'settings', 'password', 'secret',
];

describe('PRV-001 AC2: the public field check', () => {
  it('PRV-001 AC2: allowed keys pass (including pinned, blocked, clock, stage and the referee display name)', () => {
    for (const key of MUST_PASS) expect(isForbiddenPublicKey(key), key).toBe(false);
  });

  it('PRV-001 AC2: private keys are refused as whole words in camelCase and snake_case', () => {
    for (const key of MUST_REFUSE) expect(isForbiddenPublicKey(key), key).toBe(true);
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
});
