import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { hashPersonalToken } from '../service.js';

describe('REG-003 AC2: Personal token hashing', () => {
  it('REG-003 AC2: hashes a 128-bit personal token deterministically with SHA-256 without returning plaintext', () => {
    const sampleToken = '0123456789abcdef0123456789abcdef';
    const hashed = hashPersonalToken(sampleToken);

    expect(hashed).toMatch(/^[0-9a-f]{64}$/);
    expect(hashed).not.toBe(sampleToken);
    expect(hashed).toBe(createHash('sha256').update(sampleToken).digest('hex'));
    expect(hashPersonalToken(sampleToken)).toBe(hashed);
    expect(hashPersonalToken('fedcba9876543210fedcba9876543210')).not.toBe(hashed);
  });
});
