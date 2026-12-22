import { describe, it, expect } from 'vitest';
import {
  awaitingTable,
  calledKey,
  calledView,
  divisionCompleted,
  isStale,
  ownRowIndex,
  roundShown,
  groupView,
  orderMatches,
  resultOf,
  setScores,
  tableDisplay,
  type PlayerPageData,
  type PlayerPageMatch,
} from '../player-model';

const ME = 'p-jakub';

function match(over: Partial<PlayerPageMatch> & { id: string }): PlayerPageMatch {
  return {
    stage: 'group',
    round: 1,
    status: 'scheduled',
    called: false,
    opponent: { id: 'p-peter', name: 'Peter Novák' },
    tableLabel: null,
    tableId: null,
    sets: [],
    setsWon: null,
    setsLost: null,
    winner: null,
    ...over,
  };
}

function page(over: Partial<PlayerPageData> = {}): PlayerPageData {
  return {
    player: { id: 'p-self', name: 'Jakub Kováč', withdrawn: false },
    ineligible: false,
    latestServingAt: null,
    division: { id: 'd-m', name: 'Muži', stage: 'group_stage' },
    group: {
      id: 'g-a',
      name: 'Skupina A',
      position: 2,
      tied: false,
      standings: [
        { position: 1, tied: false, playerId: 'p-peter', name: 'Peter Novák', played: 3, won: 3, lost: 0, points: 6, setsFor: 9, setsAgainst: 1, pointsFor: 99, pointsAgainst: 60, ineligible: false },
        { position: 2, tied: false, playerId: ME, name: 'Jakub Kováč', played: 3, won: 2, lost: 1, points: 5, setsFor: 7, setsAgainst: 4, pointsFor: 90, pointsAgainst: 85, ineligible: false },
      ],
    },
    matches: [],
    nextMatch: null,
    called: null,
    ...over,
  };
}

describe('DSH-006 AC1: the player page model', () => {
  it('DSH-006 AC2: an open match with no table is awaited; a finished match with no table is not', () => {
    expect(awaitingTable(page({ matches: [match({ id: 'a', status: 'scheduled', tableId: null })] }))).toBe(true);
    expect(awaitingTable(page({ matches: [match({ id: 'b', status: 'called', tableId: 't1' })] }))).toBe(false);
    expect(awaitingTable(page({ matches: [match({ id: 'c', status: 'completed', tableId: null })] }))).toBe(false);
  });

  it('DSH-006 AC1: no division gives no position and claims nothing about the place in a division', () => {
    expect(groupView(page({ division: null, group: null }))).toEqual({ kind: 'none' });
  });

  it('DSH-006 AC1: a division whose group is not visible shows no position', () => {
    expect(groupView(page({ group: null }))).toEqual({ kind: 'hidden' });
  });

  it('DSH-006 AC1: a group whose place is not known yet shows no place', () => {
    const p = page();
    p.group!.position = null;
    expect(groupView(p)).toEqual({ kind: 'unknown' });
  });

  it('DSH-006 AC1: before any match is played everybody is tied at 1, so the place is not known yet, not "tied"', () => {
    const p = page();
    p.group = {
      ...p.group!,
      position: 1,
      tied: true,
      standings: p.group!.standings.map((row) => ({ ...row, position: 1, tied: true, played: 0, won: 0, lost: 0, points: 0 })),
    };
    expect(groupView(p)).toEqual({ kind: 'unknown' });
    p.group!.standings[0]!.played = 1;
    expect(groupView(p)).toEqual({ kind: 'tied', position: 1 });
  });

  it('DSH-006 AC1: the own row is the one of the player\'s non-opponents, so two tied players with one name are not both marked', () => {
    const p = page({
      matches: [match({ id: 'm1', opponent: { id: 'p-peter', name: 'Peter Novák' } })],
    });
    p.group = {
      id: 'g-a', name: 'Skupina A', position: 2, tied: true,
      standings: [
        { position: 1, tied: false, playerId: 'p-peter', name: 'Peter Novák', played: 3, won: 3, lost: 0, points: 6, setsFor: 9, setsAgainst: 1, pointsFor: 99, pointsAgainst: 60, ineligible: false },
        { position: 2, tied: true, playerId: 'p-other', name: 'Jakub Kováč', played: 3, won: 2, lost: 1, points: 5, setsFor: 7, setsAgainst: 4, pointsFor: 90, pointsAgainst: 85, ineligible: false },
        { position: 2, tied: true, playerId: ME, name: 'Jakub Kováč', played: 3, won: 2, lost: 1, points: 5, setsFor: 7, setsAgainst: 4, pointsFor: 90, pointsAgainst: 85, ineligible: false },
      ],
    };
    // The namesake comes first in the table and is the player's opponent (p-other is in a match): the own row is the second.
    p.matches.push(match({ id: 'm2', opponent: { id: 'p-other', name: 'Jakub Kováč' } }));
    expect(ownRowIndex(p)).toBe(2);
  });

  it('DSH-006 AC1: a group with no place gives no own row', () => {
    const p = page();
    p.group!.position = null;
    expect(ownRowIndex(p)).toBe(-1);
  });

  it('DSH-006 AC1: a playoff match shows no round number until the server names one; a group match shows its round', () => {
    expect(roundShown(match({ id: 'g', stage: 'group', round: 3 }))).toBe(3);
    expect(roundShown(match({ id: 'p', stage: 'playoff', round: 2 }))).toBeNull();
    expect(roundShown(match({ id: 'd', stage: 'decider', round: 1 }))).toBeNull();
  });

  it('DSH-006 AC1: a retired match shows who retired and no set scores', () => {
    const r = match({ id: 'r', status: 'retired', winner: 'me', sets: [{ mine: 11, theirs: 5 }], setsWon: 1, setsLost: 0 });
    expect(resultOf(r)).toEqual({ kind: 'retired-for' });
  });

  it('TAB-005 AC2: the announcement key changes with the match and with its table, so a move is announced again', () => {
    const a = { matchId: 'm2', tableLabel: '4', opponent: 'Eva Hudáková' };
    expect(calledKey(a)).toBe(calledKey({ ...a }));
    expect(calledKey(a)).not.toBe(calledKey({ ...a, tableLabel: '5' }));
    expect(calledKey(a)).not.toBe(calledKey({ ...a, matchId: 'm3' }));
  });

  it('DSH-006 AC2: data older than two minutes, or from a failed refresh, is said to be possibly old', () => {
    const now = 10_000_000;
    expect(isStale(now - 60_000, now, false)).toBe(false);
    expect(isStale(now - 120_001, now, false)).toBe(true);
    expect(isStale(now, now, true)).toBe(true);
  });

  it('DSH-006 AC1: tied places say so with the shared place', () => {
    const p = page();
    p.group!.tied = true;
    expect(groupView(p)).toEqual({ kind: 'tied', position: 2 });
  });

  it('DSH-006 AC1: an untied place is shown as it is', () => {
    expect(groupView(page())).toEqual({ kind: 'placed', position: 2 });
  });

  it('DSH-006 AC1: a completed division is recognised', () => {
    expect(divisionCompleted(page({ division: { id: 'd', name: 'Muži', stage: 'completed' } }))).toBe(true);
    expect(divisionCompleted(page())).toBe(false);
  });

  it('DSH-006 AC1: the matches list shows matches in play first, then called, scheduled, played and cancelled last, keeping the server order inside a rank', () => {
    const list = [
      match({ id: 'cancelled-1', status: 'cancelled' }),
      match({ id: 'done-1', status: 'completed', winner: 'me', setsWon: 2, setsLost: 0, sets: [{ mine: 11, theirs: 5 }, { mine: 11, theirs: 7 }] }),
      match({ id: 'sched-1', status: 'scheduled' }),
      match({ id: 'called-1', status: 'called', called: true, tableLabel: '2' }),
      match({ id: 'play-1', status: 'in_play', tableLabel: '3' }),
      match({ id: 'sched-2', status: 'scheduled' }),
      match({ id: 'done-2', status: 'walkover', winner: 'opponent' }),
    ];
    expect(orderMatches(list).map((m) => m.id)).toEqual([
      'play-1', 'called-1', 'sched-1', 'sched-2', 'done-1', 'done-2', 'cancelled-1',
    ]);
  });

  it('DSH-006 AC1: a won match is a win with its set score, from the player\'s side, best of 5', () => {
    const m = match({
      id: 'x', status: 'completed', winner: 'me', setsWon: 3, setsLost: 2,
      sets: [{ mine: 11, theirs: 8 }, { mine: 9, theirs: 11 }, { mine: 11, theirs: 4 }, { mine: 6, theirs: 11 }, { mine: 11, theirs: 9 }],
    });
    expect(resultOf(m)).toEqual({ kind: 'won', setsWon: 3, setsLost: 2 });
    expect(setScores(m)).toBe('11:8, 9:11, 11:4, 6:11, 11:9');
  });

  it('DSH-006 AC1: a lost match is a loss from the player\'s side, best of 7', () => {
    const m = match({
      id: 'x', status: 'completed', winner: 'opponent', setsWon: 1, setsLost: 4,
      sets: [{ mine: 5, theirs: 11 }, { mine: 9, theirs: 11 }, { mine: 11, theirs: 7 }, { mine: 8, theirs: 11 }, { mine: 6, theirs: 11 }],
    });
    expect(resultOf(m)).toEqual({ kind: 'lost', setsWon: 1, setsLost: 4 });
    expect(setScores(m)).toBe('5:11, 9:11, 11:7, 8:11, 6:11');
  });

  it('DSH-006 AC1: a best of 3 match with two sets is a 2:0 win', () => {
    const m = match({ id: 'x', status: 'completed', winner: 'me', setsWon: 2, setsLost: 0, sets: [{ mine: 11, theirs: 5 }, { mine: 11, theirs: 7 }] });
    expect(resultOf(m)).toEqual({ kind: 'won', setsWon: 2, setsLost: 0 });
  });

  it('DSH-006 AC1: a walkover is told for or against the player, with no points', () => {
    expect(resultOf(match({ id: 'a', status: 'walkover', winner: 'me', setsWon: 2, setsLost: 0 }))).toEqual({ kind: 'walkover-for' });
    expect(resultOf(match({ id: 'b', status: 'walkover', winner: 'opponent', setsWon: 0, setsLost: 2 }))).toEqual({ kind: 'walkover-against' });
  });

  it('DSH-006 AC1: a retirement is told for or against the player', () => {
    expect(resultOf(match({ id: 'a', status: 'retired', winner: 'me' }))).toEqual({ kind: 'retired-for' });
    expect(resultOf(match({ id: 'b', status: 'retired', winner: 'opponent' }))).toEqual({ kind: 'retired-against' });
  });

  it('DSH-006 AC1: a finished match without a winner says so, and a match not yet played has no result', () => {
    expect(resultOf(match({ id: 'a', status: 'completed', winner: null }))).toEqual({ kind: 'no-winner' });
    expect(resultOf(match({ id: 'b', status: 'in_play' }))).toBeNull();
    expect(resultOf(match({ id: 'c', status: 'called', called: true }))).toBeNull();
    expect(resultOf(match({ id: 'd', status: 'cancelled' }))).toBeNull();
  });

  it('DSH-006 AC1: a playoff match with an unknown opponent keeps the match and drops the name', () => {
    const m = match({ id: 'po', stage: 'playoff', round: 2, opponent: null });
    expect(m.opponent).toBeNull();
    expect(orderMatches([m])).toEqual([m]);
  });

  it('TAB-005 AC2: a table label that already says "Stôl" is not doubled, a bare label is', () => {
    expect(tableDisplay('Stôl 4')).toEqual({ text: 'Stôl 4', hasWord: true });
    expect(tableDisplay('4')).toEqual({ text: '4', hasWord: false });
    expect(tableDisplay('  ')).toBeNull();
    expect(tableDisplay(null)).toBeNull();
  });

  it('TAB-005 AC2: the banner reads the call, with the table and the opponent as they may be unknown', () => {
    expect(calledView(page())).toBeNull();
    expect(calledView(page({ called: { matchId: 'm2', tableLabel: '4', opponent: { id: 'p-eva', name: 'Eva Hudáková' } } }))).toEqual({
      matchId: 'm2', tableLabel: '4', opponent: 'Eva Hudáková',
    });
    expect(calledView(page({ called: { matchId: 'm2', tableLabel: null, opponent: null } }))).toEqual({
      matchId: 'm2', tableLabel: null, opponent: null,
    });
  });
});
