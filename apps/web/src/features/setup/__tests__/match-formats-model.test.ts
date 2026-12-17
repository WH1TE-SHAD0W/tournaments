import { describe, it, expect } from 'vitest';
import {
  applyDivisionFormat,
  changedFormatKeys,
  divisionOwnFormat,
  effectiveFormat,
  tournamentFormat,
  tournamentFormatPatch,
  FORMAT_KEYS,
  PLAYOFF_ROUND_COUNT,
} from '../setup-model';

// Synthetic settings only: the shape the server stores (DIV-010), no player data.
describe('DIV-010 AC1: tournament default best-of', () => {
  it('DIV-010 AC1: every stage and round is best of 3 until the admin sets it', () => {
    const format = tournamentFormat({});
    expect(format.group).toBe(3);
    for (let round = 1; round <= PLAYOFF_ROUND_COUNT; round++) expect(format[round]).toBe(3);
  });

  it('DIV-010 AC1: the screen offers the preliminary round and 7 playoff rounds, enough for a bracket of 100 players (128 places)', () => {
    expect(PLAYOFF_ROUND_COUNT).toBe(7);
    expect(FORMAT_KEYS).toHaveLength(PLAYOFF_ROUND_COUNT + 2);
  });

  it('DIV-010 AC1: a stored round value is read by its round number, the other rounds keep the default', () => {
    const format = tournamentFormat({ matchFormats: { group: 5, playoffRounds: { '2': 7 } } });
    expect(format.group).toBe(5);
    expect(format[2]).toBe(7);
    expect(format[1]).toBe(3);
  });

  it('DIV-010 AC1: a tournament change sends only the keys that changed, rounds merged by the server', () => {
    const saved = tournamentFormat({ matchFormats: { group: 3, playoffRounds: { '1': 5 } } });
    expect(tournamentFormatPatch(saved, { 2: 7 })).toEqual({ matchFormats: { playoffRounds: { '2': 7 } } });
    expect(tournamentFormatPatch(saved, { group: 5 })).toEqual({ matchFormats: { group: 5 } });
    expect(tournamentFormatPatch(saved, { 1: 5 })).toBeNull();
  });

  it('DIV-010 AC1: "as default" for a tournament round is the value 3, which the server stores', () => {
    const saved = tournamentFormat({ matchFormats: { playoffRounds: { '1': 5 } } });
    expect(tournamentFormatPatch(saved, { 1: 3 })).toEqual({ matchFormats: { playoffRounds: { '1': 3 } } });
  });
});

describe('DIV-010 AC2: a division overrides any stage or round', () => {
  const settings = { matchFormats: { group: 3, playoffRounds: { '1': 5, '2': 7 } } };

  it('DIV-010 AC2: a division without overrides follows the tournament, a change of the default shows up', () => {
    expect(effectiveFormat(settings, {}, 'group')).toBe(3);
    expect(effectiveFormat(settings, {}, 1)).toBe(5);
    expect(effectiveFormat({ matchFormats: { group: 5 } }, {}, 'group')).toBe(5);
  });

  it('DIV-010 AC2: a division override wins over the tournament, round by round', () => {
    const overrides = { group: 5, playoffRounds: { '2': 3 } };
    expect(effectiveFormat(settings, overrides, 'group')).toBe(5);
    expect(effectiveFormat(settings, overrides, 2)).toBe(3);
    expect(effectiveFormat(settings, overrides, 1)).toBe(5);
  });

  it('DIV-010 AC2: saving one override keeps the others and the keys the screen does not show', () => {
    const stored = { group: 5, playoffRounds: { '1': 7 }, playoff: 5 };
    const next = applyDivisionFormat(stored, { 2: 3 });
    expect(next).toEqual({ group: 5, playoffRounds: { '1': 7, '2': 3 }, playoff: 5 });
  });

  it('DIV-010 AC2: "as the tournament" removes the override and nothing else', () => {
    const stored = { group: 5, playoffRounds: { '1': 7, '2': 3 } };
    expect(applyDivisionFormat(stored, { group: null })).toEqual({ playoffRounds: { '1': 7, '2': 3 } });
    expect(applyDivisionFormat(stored, { 1: null, 2: null })).toEqual({ group: 5 });
  });

  it('DIV-010 AC2: a division with no own value shows none', () => {
    expect(divisionOwnFormat({})).toEqual(Object.fromEntries(FORMAT_KEYS.map((key) => [key, null])));
    expect(changedFormatKeys(divisionOwnFormat({ group: 5 }), { group: null })).toEqual(['group']);
  });
});

// The same cases as the server's PLAYOFF_CASES (apps/server/src/modules/scoring/__tests__/best-of-stamping.test.ts),
// so the screen's effective values and the server's resolution cannot drift apart.
const PLAYOFF_CASES: Array<{ name: string; settings: Record<string, unknown>; overrides: Record<string, unknown>; round: number; expected: number }> = [
  { name: 'preliminary round 0 takes its tournament value', settings: { matchFormats: { group: 3, playoffRounds: { '0': 5, '1': 5, '3': 7 } } }, overrides: {}, round: 0, expected: 5 },
  { name: 'first round 1 takes its tournament value', settings: { matchFormats: { group: 3, playoffRounds: { '0': 5, '1': 5, '3': 7 } } }, overrides: {}, round: 1, expected: 5 },
  { name: 'a later round 3 takes its tournament value', settings: { matchFormats: { group: 3, playoffRounds: { '0': 5, '1': 5, '3': 7 } } }, overrides: {}, round: 3, expected: 7 },
  { name: 'a round not set falls back to the default 3', settings: { matchFormats: { group: 3, playoffRounds: { '0': 5, '1': 5, '3': 7 } } }, overrides: {}, round: 2, expected: 3 },
  { name: 'a stage-wide tournament playoff value covers the round not set', settings: { matchFormats: { group: 3, playoff: 5, playoffRounds: { '3': 7 } } }, overrides: {}, round: 2, expected: 5 },
  { name: 'a division round value wins over the tournament round', settings: { matchFormats: { group: 3, playoffRounds: { '1': 5 } } }, overrides: { playoffRounds: { '1': 3 } }, round: 1, expected: 3 },
  { name: 'a division round value does not change the preliminary round', settings: { matchFormats: { group: 3, playoffRounds: { '0': 5, '1': 5 } } }, overrides: { playoffRounds: { '1': 3 } }, round: 0, expected: 5 },
  { name: 'a legacy division playoff value beats the tournament round it does not name', settings: { matchFormats: { group: 3, playoffRounds: { '0': 5, '1': 5 } } }, overrides: { playoff: 7, playoffRounds: { '1': 3 } }, round: 0, expected: 7 },
  { name: 'a legacy division playoff value does not beat the division round value', settings: { matchFormats: { group: 3 } }, overrides: { playoff: 7, playoffRounds: { '1': 3 } }, round: 1, expected: 3 },
];

describe('DIV-010 AC1/AC2: the screen resolves a playoff round like the server', () => {
  it.each(PLAYOFF_CASES)('DIV-010 AC1 AC2: $name', ({ settings, overrides, round, expected }) => {
    expect(effectiveFormat(settings, overrides, round)).toBe(expected);
  });
});
