import { describe, expect, it } from 'vitest';
import { buildBracket } from './bracket';
import {
  FORMAT_ROWS,
  legacyKeysOfRow,
  legacyRoundRow,
  playoffRowOf,
  resolveRowBestOf,
  storedRowValue,
  withRowValues,
  type PlayoffRow,
} from './matchFormat';

const qs = (n: number) => Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p${i + 1}`, groupId: null }));

/** The rows a bracket's matches fall in, by stage and round, as "stage:round → row". */
function rowsOf(players: number, mode: 'byes' | 'play_in'): Record<string, PlayoffRow> {
  const bracket = buildBracket(qs(players), mode);
  const rows: Record<string, PlayoffRow> = {};
  for (const m of bracket.matches) rows[`${m.stage}:${m.round}`] = playoffRowOf(m.round, bracket.rounds);
  return rows;
}

describe('DIV-010 item 4: playoff rows count from the final, for every bracket size', () => {
  // Brackets of 4 to 128 players without a preliminary round (a power of two fills the bracket exactly).
  const FULL: Array<[number, Record<string, PlayoffRow>]> = [
    [4, { 'main:1': 'semiFinal', 'third_place:2': 'final', 'main:2': 'final' }],
    [8, { 'main:1': 'semiFinal', 'main:2': 'semiFinal', 'third_place:3': 'final', 'main:3': 'final' }],
    [16, { 'main:1': 'roundOf16', 'main:2': 'semiFinal', 'main:3': 'semiFinal', 'third_place:4': 'final', 'main:4': 'final' }],
    [32, { 'main:1': 'roundOf16', 'main:2': 'roundOf16', 'main:3': 'semiFinal', 'main:4': 'semiFinal', 'third_place:5': 'final', 'main:5': 'final' }],
    [64, { 'main:1': 'roundOf64', 'main:2': 'roundOf16', 'main:3': 'roundOf16', 'main:4': 'semiFinal', 'main:5': 'semiFinal', 'third_place:6': 'final', 'main:6': 'final' }],
    [128, { 'main:1': 'roundOf64', 'main:2': 'roundOf64', 'main:3': 'roundOf16', 'main:4': 'roundOf16', 'main:5': 'semiFinal', 'main:6': 'semiFinal', 'third_place:7': 'final', 'main:7': 'final' }],
  ];
  for (const [players, expected] of FULL) {
    for (const mode of ['byes', 'play_in'] as const) {
      it(`DIV-010 AC4: ${players} players (${mode}, no preliminary round): the final and the third-place match share the final row`, () => {
        expect(rowsOf(players, mode)).toEqual(expected);
      });
    }
  }

  // With a preliminary round (play-in mode, a size between powers of two): the play-in is its own row; the main bracket
  // is the next power of two below and its rounds count from its final.
  const PLAY_IN: Array<[number, Record<string, PlayoffRow>]> = [
    [6, { 'play_in:0': 'preliminary', 'main:1': 'semiFinal', 'third_place:2': 'final', 'main:2': 'final' }],
    [12, { 'play_in:0': 'preliminary', 'main:1': 'semiFinal', 'main:2': 'semiFinal', 'third_place:3': 'final', 'main:3': 'final' }],
    [20, { 'play_in:0': 'preliminary', 'main:1': 'roundOf16', 'main:2': 'semiFinal', 'main:3': 'semiFinal', 'third_place:4': 'final', 'main:4': 'final' }],
    [40, { 'play_in:0': 'preliminary', 'main:1': 'roundOf16', 'main:2': 'roundOf16', 'main:3': 'semiFinal', 'main:4': 'semiFinal', 'third_place:5': 'final', 'main:5': 'final' }],
    [100, { 'play_in:0': 'preliminary', 'main:1': 'roundOf64', 'main:2': 'roundOf16', 'main:3': 'roundOf16', 'main:4': 'semiFinal', 'main:5': 'semiFinal', 'third_place:6': 'final', 'main:6': 'final' }],
  ];
  for (const [players, expected] of PLAY_IN) {
    it(`DIV-010 AC4: ${players} players with a preliminary round: Predkolo is its own row`, () => {
      expect(rowsOf(players, 'play_in')).toEqual(expected);
    });
  }

  it('DIV-010 AC4: a bracket with byes (no preliminary round) places its rounds by the full bracket size', () => {
    // 100 players in byes mode fill a 128-place bracket: 7 rounds, the first is 1/64.
    const rows = rowsOf(100, 'byes');
    expect(rows['main:1']).toBe('roundOf64');
    expect(rows['main:7']).toBe('final');
    expect(Object.values(rows)).not.toContain('preliminary');
  });

  it('DIV-010 AC4: in a 16-player bracket only the three rows nearest the final occur', () => {
    expect(new Set(Object.values(rowsOf(16, 'byes')))).toEqual(new Set(['roundOf16', 'semiFinal', 'final']));
  });
});

describe('DIV-010 item 5 and its old-values Default', () => {
  it('DIV-010 AC5: division row, division playoff-wide, tournament row, tournament playoff-wide, then 3', () => {
    const tournament = { playoff: 5, playoffRows: { final: 7 } };
    expect(resolveRowBestOf(tournament, { playoffRows: { final: 3 }, playoff: 5 }, 'final')).toBe(3);
    expect(resolveRowBestOf(tournament, { playoff: 5 }, 'final')).toBe(5);
    expect(resolveRowBestOf(tournament, {}, 'final')).toBe(7);
    expect(resolveRowBestOf(tournament, {}, 'semiFinal')).toBe(5);
    expect(resolveRowBestOf({}, {}, 'semiFinal')).toBe(3);
    expect(resolveRowBestOf({ group: 5, playoff: 7 }, '{"playoff":7}', 'group')).toBe(5); // playoff-wide never covers the group stage
    expect(resolveRowBestOf('not json', null, 'final')).toBe(3);
  });

  it('DIV-010 Default (old values): old round keys are read as in a 7-round bracket', () => {
    expect(['0', '1', '2', '3', '4', '5', '6', '7'].map(legacyRoundRow)).toEqual([
      'preliminary', 'roundOf64', 'roundOf64', 'roundOf16', 'roundOf16', 'semiFinal', 'semiFinal', 'final',
    ]);
    expect(legacyRoundRow('8')).toBeNull();
    expect(legacyRoundRow('final')).toBeNull();
    expect(legacyKeysOfRow('semiFinal')).toEqual(['5', '6']);
  });

  it('DIV-010 Default (old values): of two old rounds of one row the one nearer the final wins; a row key wins over both', () => {
    expect(storedRowValue({ playoffRounds: { '5': 7, '6': 3 } }, 'semiFinal')).toBe(3);
    expect(storedRowValue({ playoffRounds: { '6': 3, '5': 7 } }, 'semiFinal')).toBe(3);
    expect(storedRowValue({ playoffRounds: { '5': 7 } }, 'semiFinal')).toBe(7);
    expect(storedRowValue({ playoffRounds: { '5': 7 }, playoffRows: { semiFinal: 5 } }, 'semiFinal')).toBe(5);
    expect(storedRowValue({ playoffRounds: { '5': 4 } }, 'semiFinal')).toBeUndefined();
  });

  it('DIV-010 Default (old values): saving a row writes its key and removes the old keys read under it', () => {
    const before = { group: 5, playoff: 7, playoffRounds: { '0': 5, '5': 7, '6': 3, '7': 5 } };
    expect(withRowValues(before, { semiFinal: 5 })).toEqual({ group: 5, playoff: 7, playoffRows: { semiFinal: 5 }, playoffRounds: { '0': 5, '7': 5 } });
    // "As the tournament" removes the row and its old keys.
    expect(withRowValues({ playoffRows: { final: 7 }, playoffRounds: { '7': 5 } }, { final: null, group: null })).toEqual({});
    expect(withRowValues('{"group":3}', {})).toEqual({ group: 3 });
  });

  it('DIV-010 AC1: the table has the group stage, then Predkolo, then the playoff rows inward to the final', () => {
    expect(FORMAT_ROWS).toEqual(['group', 'preliminary', 'roundOf64', 'roundOf16', 'semiFinal', 'final']);
  });
});
