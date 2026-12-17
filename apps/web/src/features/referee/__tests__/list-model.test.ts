import { describe, it, expect } from 'vitest';
import { buildListModel, rowKind } from '../list-model';
import type { RefereeMatch, RefereeMatches } from '../matches-query';

// Synthetic Slovak names from docs/05-slovak.md.
const match = (over: Partial<RefereeMatch> = {}): RefereeMatch =>
  ({
    id: 'm1',
    version: 1,
    status: 'scheduled',
    stage: 'group',
    round: 1,
    queuePosition: 1,
    divisionName: 'Muži 18-35',
    groupName: 'Skupina A',
    playerA: { id: 'a', name: 'Jozef Horváth' },
    playerB: { id: 'b', name: 'Mária Kováčová' },
    refereeName: null,
    lock: 'none',
    calledAt: null,
    noShowAt: null,
    score: null,
    ...over,
  }) as RefereeMatch;

const table = (id: string, label: string, matches: RefereeMatch[], status: 'free' | 'in_play' | 'out_of_service' = 'free') => ({
  id,
  label,
  status,
  matches,
});

describe('SCO-002: the referee list model', () => {
  it('SCO-002 AC2: tables keep the server order, each table\'s called match first, and the matches without a table come last', () => {
    const data = {
      tables: [
        table('t1', '1', [match({ id: 'c', status: 'called' }), match({ id: 'q' })]),
        table('t2', '2', [match({ id: 'z' })]),
      ],
      rest: [match({ id: 'r', status: 'called' })],
    } as unknown as RefereeMatches;
    const model = buildListModel(data);
    expect(model.tables.map((tb) => tb.label)).toEqual(['1', '2']);
    expect(model.tables[0].rows.map((r) => r.match.id)).toEqual(['c', 'q']);
    expect(model.rest.map((r) => r.match.id)).toEqual(['r']);
    expect(model.total).toBe(4);
  });

  it('SCO-002 AC1: a called or queued match is startable, a match in play on another device is live with the referee name in the row', () => {
    expect(rowKind(match({ status: 'called' }))).toBe('startable');
    expect(rowKind(match({ status: 'scheduled' }))).toBe('startable');
    expect(rowKind(match({ status: 'in_play', lock: 'other', refereeName: 'Dušan Hudák' }))).toBe('live');
    expect(rowKind(match({ status: 'in_play', lock: 'none' }))).toBe('live');
  });

  it('SCO-002 AC3: an expired lock is told apart from a live one', () => {
    expect(rowKind(match({ status: 'in_play', lock: 'expired', refereeName: 'Dušan Hudák' }))).toBe('expired');
    const model = buildListModel({ tables: [table('t1', '1', [match({ status: 'in_play', lock: 'expired' })], 'in_play')], rest: [] } as unknown as RefereeMatches);
    expect(model.tables[0].rows[0].kind).toBe('expired');
  });

  it('SCO-002 AC1: the match this device holds is above the tables and is not listed again under its table', () => {
    const own = match({ id: 'mine', status: 'in_play', lock: 'own', refereeName: 'Dušan Hudák' });
    const model = buildListModel({ tables: [table('t1', '1', [own, match({ id: 'q' })], 'in_play')], rest: [] } as unknown as RefereeMatches);
    expect(model.own.map((m) => m.id)).toEqual(['mine']);
    expect(model.tables[0].rows.map((r) => r.match.id)).toEqual(['q']);
    expect(model.total).toBe(2);
  });

  it('SCO-002 AC1: a table with nothing to show is left out, and no data gives an empty model', () => {
    const model = buildListModel({ tables: [table('t1', '1', [match({ status: 'in_play', lock: 'own' })], 'in_play')], rest: [] } as unknown as RefereeMatches);
    expect(model.tables).toEqual([]);
    expect(buildListModel(undefined)).toEqual({ total: 0, own: [], tables: [], rest: [] });
  });
});
