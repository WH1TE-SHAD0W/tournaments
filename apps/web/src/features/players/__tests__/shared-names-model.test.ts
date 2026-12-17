import { describe, it, expect } from 'vitest';
import { normalizedName, sharedNameGroups } from '../shared-names-model';
import type { AdminPlayer } from '../players-api';

// Synthetic Slovak names (docs/05-slovak.md). The expected values are what the server's normalizedNameSql gives in Postgres
// (checked against the test database): trim of spaces, whitespace runs to one space, lower case, unaccent.
const player = (id: string, name: string, extra: Partial<AdminPlayer> = {}): AdminPlayer => ({
  id,
  name,
  age: 30,
  sex: 'M',
  status: 'active',
  source: 'admin',
  divisionId: null,
  phone: null,
  email: null,
  createdAt: '2026-12-01T08:00:00Z',
  ...extra,
});

describe('REG-004 AC3: the name comparison matches the server', () => {
  it('REG-004 AC3: ignores case, diacritics and extra spaces, as normalizedNameSql does', () => {
    expect(normalizedName('Mária  Kováčová')).toBe('maria kovacova');
    expect(normalizedName('  maria kovacova ')).toBe('maria kovacova');
    expect(normalizedName('ĽUBOMÍR   ČIERNY')).toBe('lubomir cierny');
    expect(normalizedName('Ľubomír\u00a0Čierny')).toBe('lubomir cierny');
    expect(normalizedName('Ďurica Šťastná')).toBe('durica stastna');
    expect(normalizedName('Ján Ďurčo ml.')).toBe('jan durco ml.');
    expect(normalizedName('Anna\n\nBôrik')).toBe('anna borik');
  });

  it('REG-004 AC3: removes only spaces at the ends, like Postgres trim (a tab stays a space inside)', () => {
    expect(normalizedName('\tAnna')).toBe(' anna');
  });

  it('REG-004 AC3: a different letter stays different (Mária is not Maria Kovacova)', () => {
    expect(normalizedName('Mária')).not.toBe(normalizedName('Maria Kovacova'));
    expect(normalizedName('Peter Novák')).not.toBe(normalizedName('Peter Novak ml.'));
  });
});

describe('REG-004 AC3: the shared-name groups', () => {
  it('REG-004 AC3: groups players who share a name whatever their age and sex', () => {
    const groups = sharedNameGroups([
      player('a', 'Martin Čulák', { age: 9, sex: 'M' }),
      player('b', 'martin  culak', { age: 41, sex: 'F' }),
      player('c', 'Peter Novák', { age: 30 }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].players.map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('REG-004 AC3: a withdrawn player does not count', () => {
    const groups = sharedNameGroups([player('a', 'Martin Čulák'), player('b', 'Martin Čulák', { status: 'withdrawn' })]);
    expect(groups).toHaveLength(0);
  });

  it('REG-004 AC3: pending and waitlisted players count', () => {
    const groups = sharedNameGroups([player('a', 'Martin Čulák'), player('b', 'Martin Čulák', { status: 'waitlist' }), player('c', 'Martin Čulák', { status: 'pending' })]);
    expect(groups[0].players).toHaveLength(3);
  });

  it('REG-004 AC3: the warning goes away once the names differ', () => {
    const before = sharedNameGroups([player('a', 'Martin Čulák'), player('b', 'Martin Čulák')]);
    expect(before).toHaveLength(1);
    const after = sharedNameGroups([player('a', 'Martin Čulák ml.'), player('b', 'Martin Čulák')]);
    expect(after).toHaveLength(0);
  });
});
