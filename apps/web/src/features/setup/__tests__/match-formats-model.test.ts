import { describe, it, expect } from 'vitest';
import { playoffRowOf } from '@tournaments/rules';
import {
  applyDivisionFormat,
  changedFormatKeys,
  divisionOwnFormat,
  effectiveFormat,
  tournamentFormat,
  tournamentFormatPatch,
  FORMAT_KEYS,
  PLAYOFF_KEYS,
} from '../setup-model';

// Synthetic settings only: the shape the server stores (DIV-010), no player data.
describe('DIV-010 AC1: tournament default best-of, one row per stage', () => {
  it('DIV-010 AC1: every row is best of 3 until the admin sets it', () => {
    const format = tournamentFormat({});
    for (const key of FORMAT_KEYS) expect(format[key]).toBe(3);
  });

  it('DIV-010 AC1: the table has the group stage, Predkolo and four playoff rows counted from the final', () => {
    expect(FORMAT_KEYS).toEqual(['group', 'preliminary', 'roundOf64', 'roundOf16', 'semiFinal', 'final']);
    expect(PLAYOFF_KEYS).toEqual(['preliminary', 'roundOf64', 'roundOf16', 'semiFinal', 'final']);
  });

  it('DIV-010 AC1: a stored row value is read by its row, the other rows keep the default', () => {
    const format = tournamentFormat({ matchFormats: { group: 5, playoffRows: { semiFinal: 7 } } });
    expect(format.group).toBe(5);
    expect(format.semiFinal).toBe(7);
    expect(format.final).toBe(3);
  });

  it('DIV-010 AC1: a tournament change sends only the rows that changed, merged by the server', () => {
    const saved = tournamentFormat({ matchFormats: { group: 3, playoffRows: { final: 5 } } });
    expect(tournamentFormatPatch(saved, { semiFinal: 7 })).toEqual({ matchFormats: { playoffRows: { semiFinal: 7 } } });
    expect(tournamentFormatPatch(saved, { group: 5 })).toEqual({ matchFormats: { group: 5 } });
    expect(tournamentFormatPatch(saved, { final: 5 })).toBeNull();
  });

  it('DIV-010 AC1: "as default" for a tournament row is the value 3, which the server stores', () => {
    const saved = tournamentFormat({ matchFormats: { playoffRows: { final: 5 } } });
    expect(tournamentFormatPatch(saved, { final: 3 })).toEqual({ matchFormats: { playoffRows: { final: 3 } } });
  });

  it('DIV-010 Default (old values): an old per-round value shows under its row, as in a 7-round bracket', () => {
    const format = tournamentFormat({ matchFormats: { playoffRounds: { '0': 5, '5': 3, '6': 7, '7': 5 } } });
    expect(format.preliminary).toBe(5);
    expect(format.semiFinal).toBe(7); // old rounds 5 and 6 differ: 6, nearer the final, wins
    expect(format.final).toBe(5);
    expect(format.roundOf16).toBe(3);
  });
});

describe('DIV-010 AC2: a division overrides any row; "Ako turnaj" follows the tournament', () => {
  const settings = { matchFormats: { group: 3, playoffRows: { semiFinal: 5, final: 7 } } };

  it('DIV-010 AC2: a division without overrides follows the tournament, a change of the default shows up', () => {
    expect(effectiveFormat(settings, {}, 'group')).toBe(3);
    expect(effectiveFormat(settings, {}, 'semiFinal')).toBe(5);
    expect(effectiveFormat({ matchFormats: { group: 5 } }, {}, 'group')).toBe(5);
  });

  it('DIV-010 AC2: a division override wins over the tournament, row by row', () => {
    const overrides = { group: 5, playoffRows: { final: 3 } };
    expect(effectiveFormat(settings, overrides, 'group')).toBe(5);
    expect(effectiveFormat(settings, overrides, 'final')).toBe(3);
    expect(effectiveFormat(settings, overrides, 'semiFinal')).toBe(5);
  });

  it('DIV-010 AC2: saving one override keeps the others and the keys the screen does not show', () => {
    const stored = { group: 5, playoffRows: { final: 7 }, playoffRounds: { '0': 5 }, playoff: 5 };
    expect(applyDivisionFormat(stored, { semiFinal: 3 })).toEqual({ group: 5, playoffRows: { final: 7, semiFinal: 3 }, playoffRounds: { '0': 5 }, playoff: 5 });
  });

  it('DIV-010 AC2: "Ako turnaj" removes the override (and the old keys of its row) and nothing else', () => {
    const stored = { group: 5, playoffRows: { final: 7, semiFinal: 3 }, playoffRounds: { '7': 5, '0': 7 } };
    expect(applyDivisionFormat(stored, { group: null })).toEqual({ playoffRows: { final: 7, semiFinal: 3 }, playoffRounds: { '7': 5, '0': 7 } });
    expect(applyDivisionFormat(stored, { final: null, semiFinal: null })).toEqual({ group: 5, playoffRounds: { '0': 7 } });
  });

  it('DIV-010 AC2: a playoff-wide value saved before shows as the division\'s own on every playoff row', () => {
    expect(divisionOwnFormat({ playoff: 7 })).toEqual({ group: null, preliminary: 7, roundOf64: 7, roundOf16: 7, semiFinal: 7, final: 7 });
  });

  it('DIV-010 AC2: "Ako turnaj" on one row with a playoff-wide value saved before keeps the other rows as they played', () => {
    const next = applyDivisionFormat({ playoff: 7, playoffRows: { final: 3 } }, { semiFinal: null });
    expect(next).toEqual({ playoffRows: { preliminary: 7, roundOf64: 7, roundOf16: 7, final: 3 } });
    expect(effectiveFormat(settings, next, 'semiFinal')).toBe(5); // the tournament's value now
    expect(divisionOwnFormat(next).semiFinal).toBeNull();
  });

  it('DIV-010 AC2: a division with no own value shows none', () => {
    expect(divisionOwnFormat({})).toEqual(Object.fromEntries(FORMAT_KEYS.map((key) => [key, null])));
    expect(changedFormatKeys(divisionOwnFormat({ group: 5 }), { group: null })).toEqual(['group']);
  });
});

// The same cases as the server's PLAYOFF_CASES (apps/server/src/modules/scoring/__tests__/best-of-stamping.test.ts),
// so the screen's effective values and the server's resolution cannot drift apart.
const ROWS = { preliminary: 7, roundOf64: 5, roundOf16: 3, semiFinal: 5, final: 7 };
const PLAYOFF_CASES: Array<{ name: string; settings: Record<string, unknown>; overrides: Record<string, unknown>; round: number; mainRounds: number; expected: number }> = [
  { name: 'the final of a 2-round bracket', settings: { matchFormats: { playoffRows: ROWS } }, overrides: {}, round: 2, mainRounds: 2, expected: 7 },
  { name: 'the first round of a 2-round bracket is the semi-final row', settings: { matchFormats: { playoffRows: ROWS } }, overrides: {}, round: 1, mainRounds: 2, expected: 5 },
  { name: 'round 1 of a 4-round bracket (round of 16) is the round-of-16 row', settings: { matchFormats: { playoffRows: ROWS } }, overrides: {}, round: 1, mainRounds: 4, expected: 3 },
  { name: 'round 2 of a 4-round bracket (quarter-final) is the semi-final row', settings: { matchFormats: { playoffRows: ROWS } }, overrides: {}, round: 2, mainRounds: 4, expected: 5 },
  { name: 'round 1 of a 7-round bracket (1/64) is the 1/32 and 1/64 row', settings: { matchFormats: { playoffRows: ROWS } }, overrides: {}, round: 1, mainRounds: 7, expected: 5 },
  { name: 'the preliminary round 0 is its own row whatever the size', settings: { matchFormats: { playoffRows: ROWS } }, overrides: {}, round: 0, mainRounds: 3, expected: 7 },
  { name: 'a row not set falls back to the default 3', settings: { matchFormats: { playoffRows: { final: 7 } } }, overrides: {}, round: 1, mainRounds: 3, expected: 3 },
  { name: 'a division row wins over the tournament row', settings: { matchFormats: { playoffRows: { final: 7 } } }, overrides: { playoffRows: { final: 5 } }, round: 3, mainRounds: 3, expected: 5 },
  { name: 'a division row does not change another row', settings: { matchFormats: { playoffRows: { semiFinal: 5 } } }, overrides: { playoffRows: { final: 7 } }, round: 2, mainRounds: 3, expected: 5 },
  { name: 'a tournament playoff-wide value saved before covers a row not set', settings: { matchFormats: { playoff: 5, playoffRows: { final: 7 } } }, overrides: {}, round: 1, mainRounds: 3, expected: 5 },
  { name: 'a division playoff-wide value saved before beats the tournament row', settings: { matchFormats: { playoffRows: { preliminary: 5 } } }, overrides: { playoff: 7 }, round: 0, mainRounds: 3, expected: 7 },
  { name: 'a division playoff-wide value does not beat the division row', settings: {}, overrides: { playoff: 7, playoffRows: { final: 3 } }, round: 3, mainRounds: 3, expected: 3 },
  { name: 'old round 7 is read under the final row', settings: { matchFormats: { playoffRounds: { '7': 7 } } }, overrides: {}, round: 3, mainRounds: 3, expected: 7 },
  { name: 'old rounds 5 and 6 differ: the one nearer the final (6) wins', settings: { matchFormats: { playoffRounds: { '5': 3, '6': 5 } } }, overrides: {}, round: 2, mainRounds: 3, expected: 5 },
  { name: 'old round 0 is read under the preliminary row', settings: { matchFormats: { playoffRounds: { '0': 5 } } }, overrides: {}, round: 0, mainRounds: 4, expected: 5 },
  { name: 'a row key wins over an old round of that row', settings: { matchFormats: { playoffRounds: { '7': 5 }, playoffRows: { final: 3 } } }, overrides: {}, round: 3, mainRounds: 3, expected: 3 },
  { name: 'an old division round is read under its row and beats the tournament row', settings: { matchFormats: { playoffRows: { final: 3 } } }, overrides: { playoffRounds: { '7': 7 } }, round: 4, mainRounds: 4, expected: 7 },
];

describe('DIV-010 AC4 AC5: the screen resolves a playoff row like the server', () => {
  it.each(PLAYOFF_CASES)('DIV-010 AC4 AC5: $name', ({ settings, overrides, round, mainRounds, expected }) => {
    expect(effectiveFormat(settings, overrides, playoffRowOf(round, mainRounds))).toBe(expected);
  });
});
