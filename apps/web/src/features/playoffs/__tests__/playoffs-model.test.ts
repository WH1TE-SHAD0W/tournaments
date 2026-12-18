import { describe, expect, it } from 'vitest';
import { buildBracket } from '@tournaments/rules';
import { bracketColumns, canChooseDecider, confirmBlock, countText, lastSpotTieOpen, sheetRounds, suggestedTotal } from '../playoffs-model';
import { sheetGeometry } from '../../dashboard/playoffs/bracket-sheet';
import { previewFor, settledView, tiedView } from './fixtures';

const seeds = (n: number) => Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p-${i + 1}`, groupId: i % 2 ? 'g-b' : 'g-a' }));

describe('playoffs-model', () => {
  it('BRK-004 AC1: a bracket is laid out as play-in, main rounds, final, then the third-place match', () => {
    const { columns, numberOf } = bracketColumns(buildBracket(seeds(6), 'play_in'));
    expect(columns.map((c) => c.name.key)).toEqual(['playIn', 'semi', 'final', 'thirdPlace']);
    expect(numberOf.get('P1')).toBe(1);
    const byes = bracketColumns(buildBracket(seeds(6), 'byes')).columns;
    expect(byes.map((c) => c.name.key)).toEqual(['quarter', 'semi', 'final', 'thirdPlace']);
  });

  it('BRK-004 AC1 (#1054): the bracket becomes the sheet\'s rounds: play-in as round 0, the links from each match to the next, the third place left out', () => {
    const bracket = buildBracket(seeds(6), 'play_in');
    const { numberOf } = bracketColumns(bracket);
    const rounds = sheetRounds(bracket, numberOf);
    expect(rounds.map((r) => r.round)).toEqual([0, 1, 2]);
    const all = rounds.flatMap((r) => r.matches);
    expect(all.some((m) => m.source.stage === 'third_place')).toBe(false);
    const p1 = bracket.matches.find((m) => m.key === 'P1')!;
    expect(all.find((m) => m.id === 'P1')).toMatchObject({ round: 0, nextMatchId: p1.nextMatchKey, nextSlot: p1.nextSlot, number: 1 });
    expect(p1.nextMatchKey).toMatch(/^R1M/);
    // The shared geometry draws one connector per link and numbers the six draw positions.
    const geometry = sheetGeometry(rounds);
    expect(geometry.connectors).toHaveLength(all.filter((m) => m.nextMatchId).length);
    expect(geometry.entries.map((e) => e.number)).toEqual([1, 2, 3, 4, 5, 6]);
    // Byes mode: seeds 1 and 2 stand straight in their semi-final boxes, so they are draw positions too.
    const byes = buildBracket(seeds(6), 'byes');
    expect(sheetGeometry(sheetRounds(byes, bracketColumns(byes).numberOf)).entries).toHaveLength(6);
  });

  it('BRK-004 AC1: a count is one number when fewest and most agree, else a range', () => {
    expect(countText({ fewest: 2, most: 2 })).toBe('2');
    expect(countText({ fewest: 1, most: 3 })).toBe('1–3');
  });

  it('BRK-003 AC1: a tie is open until a decider settles it; a decider is offered only when the server accepts one', () => {
    const tied = tiedView();
    expect(lastSpotTieOpen(tied)).toBe(true);
    expect(canChooseDecider(tied)).toBe(true);
    expect(canChooseDecider({ ...tied, groupTies: [{ groupId: 'g-a', groupName: 'Skupina A', players: [], positionFrom: 2, positionTo: 3, qualified: 1, heldBack: true }] })).toBe(false);
    const waiting = tiedView();
    waiting.lastSpotTie!.decider = { kind: 'mini_round_robin', status: 'waiting', matchIds: ['m-1'], seed: null, chosen: null };
    expect(canChooseDecider(waiting)).toBe(false);
    const again = tiedView();
    again.lastSpotTie!.decider = { kind: 'play_in', status: 'still_tied', matchIds: ['m-1'], seed: null, chosen: null };
    expect(canChooseDecider(again)).toBe(true);
    expect(lastSpotTieOpen(settledView())).toBe(false);
  });

  it('BRK-003 AC2, BRK-004 AC3: Confirm is allowed only for a settled view with a buildable preview', () => {
    const settled = settledView();
    expect(confirmBlock(settled, previewFor(settled))).toBeNull();
    const tied = tiedView();
    expect(confirmBlock(tied, previewFor(tied))).toBe('tie');
    const provisional = { ...settled, status: 'provisional' as const };
    expect(confirmBlock(provisional, previewFor(provisional))).toBe('provisional');
    const one = settledView(2);
    one.qualifiers = one.qualifiers.slice(0, 1);
    expect(confirmBlock(one, { ...previewFor(settled), canConfirm: false, blocker: 'too_few_qualifiers', brackets: null })).toBe('tooFew');
    expect(confirmBlock(undefined, undefined)).toBe('loading');
  });

  it('BRK-002 AC1, RUL-009 AC1: the suggested total is the largest power of two not above the players in the groups', () => {
    const cases: [number, number | null][] = [
      [15, 8], [16, 16], [17, 16], [31, 16], [32, 32], [4, 4], [3, 2], [2, 2], [100, 64], [1, null], [0, null],
    ];
    for (const [players, total] of cases) expect(suggestedTotal(players), `${players} players`).toBe(total);
  });
});
