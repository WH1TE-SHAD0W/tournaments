import { describe, expect, it } from 'vitest';
import type { PublicBracketMatch } from '../bracket-api';
import { podium } from '../bracket-podium';

const P = {
  a: { id: 'pa', name: 'Mária Kováčová' },
  b: { id: 'pb', name: 'Peter Novák' },
  c: { id: 'pc', name: 'Lucia Szabová' },
  d: { id: 'pd', name: 'Zuzana Balážová' },
};

function bm(id: string, round: number, over: Partial<PublicBracketMatch> = {}): PublicBracketMatch {
  return {
    id, stage: 'playoff', round, status: 'scheduled', called: false, playerA: null, playerB: null, sets: [],
    setsWonA: null, setsWonB: null, winnerId: null, tableLabel: null,
    nextMatchId: null, nextSlot: null, loserNextMatchId: null, loserNextSlot: null, ...over,
  };
}

const four = (final: Partial<PublicBracketMatch>, third: Partial<PublicBracketMatch>) => ({
  rounds: [
    { round: 1, matches: [bm('s1', 1, { nextMatchId: 'f', nextSlot: 'A' }), bm('s2', 1, { nextMatchId: 'f', nextSlot: 'B' })] },
    { round: 2, matches: [bm('f', 2, { playerA: P.a, playerB: P.b, ...final })] },
  ],
  thirdPlace: bm('t', 2, { playerA: P.c, playerB: P.d, ...third }),
});

const names = (places: ReturnType<typeof podium>) => places.map((p) => `${p.place}:${p.player?.name ?? '-'}`);

describe('DSH-005 AC3 (#1053 AC4): the podium under the final', () => {
  it('DSH-005 AC3: before the final and the third-place match are final, every place is open', () => {
    expect(names(podium(four({ status: 'in_play' }, { status: 'scheduled' })))).toEqual(['1:-', '2:-', '3:-']);
  });

  it('DSH-005 AC3: a completed final gives 1st and 2nd; a completed third-place match gives 3rd', () => {
    expect(names(podium(four({ status: 'completed', winnerId: 'pb' }, { status: 'completed', winnerId: 'pc' })))).toEqual([
      '1:Peter Novák', '2:Mária Kováčová', '3:Lucia Szabová',
    ]);
  });

  it('DSH-005 AC3: a walkover or a retirement is final too; the places fill in independently', () => {
    expect(names(podium(four({ status: 'walkover', winnerId: 'pa' }, { status: 'in_play' })))).toEqual([
      '1:Mária Kováčová', '2:Peter Novák', '3:-',
    ]);
    expect(names(podium(four({ status: 'scheduled' }, { status: 'retired', winnerId: 'pd' })))).toEqual(['1:-', '2:-', '3:Zuzana Balážová']);
  });

  it('DSH-005 AC3: without a third-place match, 3rd place is the loser of the one match before the final (BRK-006)', () => {
    const three = (semi: Partial<PublicBracketMatch>) => ({
      rounds: [
        { round: 1, matches: [bm('s1', 1, { playerA: P.c, playerB: P.d, nextMatchId: 'f', nextSlot: 'B', ...semi })] },
        { round: 2, matches: [bm('f', 2, { playerA: P.a })] },
      ],
      thirdPlace: null,
    });
    expect(names(podium(three({ status: 'in_play' })))).toEqual(['1:-', '2:-', '3:-']);
    expect(names(podium(three({ status: 'completed', winnerId: 'pc' })))).toEqual(['1:-', '2:-', '3:Zuzana Balážová']);
  });

  it('DSH-005 AC3: a bracket that is only a final has 1st and 2nd place only', () => {
    const final = { rounds: [{ round: 1, matches: [bm('f', 1, { playerA: P.a, playerB: P.b, status: 'completed', winnerId: 'pa' })] }], thirdPlace: null };
    expect(names(podium(final))).toEqual(['1:Mária Kováčová', '2:Peter Novák']);
  });

  it('DSH-001 AC3: a place carries the id and full name only', () => {
    const places = podium(four({ status: 'completed', winnerId: 'pa', playerA: { ...P.a, age: 30, sex: 'F' } as never }, {}));
    expect(places[0]!.player).toEqual({ id: 'pa', name: 'Mária Kováčová' });
  });
});
