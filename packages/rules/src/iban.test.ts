import { describe, expect, it } from 'vitest';
import { formatIban, isValidIban, normalizeIban } from './iban.js';

// Published example IBANs only, never a real account.
const SK = 'SK3112000000198742637541';

describe('IBAN check (SPN-011 item 2)', () => {
  it('SPN-011 AC2: a valid IBAN passes, also with spaces and lower case, and is stored without them in upper case', () => {
    for (const typed of [SK, 'SK31 1200 0000 1987 4263 7541', 'sk31 1200 0000 1987 4263 7541', ' CZ65 0800 0000 1920 0014 5399 ']) {
      expect(isValidIban(typed)).toBe(true);
    }
    expect(normalizeIban('sk31 1200 0000 1987 4263 7541')).toBe(SK);
  });

  it('SPN-011 AC2: a wrong checksum, a wrong length for the country, an unknown country and other text fail', () => {
    for (const typed of [
      'SK32 1200 0000 1987 4263 7541',
      'SK31 1200 0000 1987 4263 754',
      'SK31 1200 0000 1987 4263 75411',
      'ZZ31 1200 0000 1987 4263 7541',
      'SK31-1200-0000-1987-4263-7541',
      '',
      'neviem',
    ]) {
      expect(isValidIban(typed)).toBe(false);
    }
  });

  it('SPN-012 AC2: the IBAN is written in groups of four', () => {
    expect(formatIban(SK)).toBe('SK31 1200 0000 1987 4263 7541');
    expect(formatIban('sk31 1200')).toBe('SK31 1200');
  });
});
