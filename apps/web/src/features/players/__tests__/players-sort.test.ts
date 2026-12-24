import { describe, expect, it } from 'vitest';
import { DEFAULT_SORT, nextSort, sortPlayers, type SortKey, type SortWords } from '../players-sort';
import type { AdminPlayer } from '../players-api';

// Synthetic Slovak sample names (docs/05-slovak.md).
const player = (name: string, over: Partial<AdminPlayer> = {}): AdminPlayer => ({
  id: name, name, age: 30, sex: 'M', status: 'active', source: 'qr', divisionId: 'd1', phase: 1, phone: null, email: null, createdAt: null, arrivedAt: null, ...over,
});

const words: SortWords = {
  sex: (p) => (p.sex === null ? null : { M: 'Muž', F: 'Žena', other: 'Neuvedené' }[p.sex]),
  status: (p) => ({ active: 'Aktívny', withdrawn: 'Odhlásený', waitlist: 'Na čakacej listine', pending: 'Čaká na schválenie' })[p.status],
  source: (p) => ({ qr: 'QR kód', admin: 'Pridal admin' })[p.source],
  division: (p) => (p.divisionId === null ? null : { d1: 'Muži 18–35', d2: 'Deti do 18' }[p.divisionId] ?? 'Neznáma kategória'),
};

const names = (players: AdminPlayer[], key: SortKey, dir: 'asc' | 'desc') => sortPlayers(players, { key, dir }, words).map((p) => p.name);

describe('ADM-003 AC7: sorting the players list', () => {
  it('ADM-003 AC7: a tap sorts ascending first and descending on the next tap; another column starts ascending', () => {
    expect(nextSort(DEFAULT_SORT, 'age')).toEqual({ key: 'age', dir: 'asc' });
    expect(nextSort({ key: 'age', dir: 'asc' }, 'age')).toEqual({ key: 'age', dir: 'desc' });
    expect(nextSort({ key: 'age', dir: 'desc' }, 'age')).toEqual({ key: 'age', dir: 'asc' });
    expect(nextSort({ key: 'age', dir: 'desc' }, 'sex')).toEqual({ key: 'sex', dir: 'asc' });
  });

  it('ADM-003 AC1, AC7: names follow Slovak collation, Č after C and Š after S, both ways', () => {
    const list = ['Štefan Kováč', 'Dana Nováková', 'Čeněk Tóth', 'Cyril Varga', 'Stano Horváth'].map((n) => player(n));
    const slovak = ['Cyril Varga', 'Čeněk Tóth', 'Dana Nováková', 'Stano Horváth', 'Štefan Kováč'];
    expect(names(list, 'name', 'asc')).toEqual(slovak);
    expect(names(list, 'name', 'desc')).toEqual([...slovak].reverse());
  });

  const cases: [SortKey, Partial<AdminPlayer>, Partial<AdminPlayer>][] = [
    ['age', { age: 9 }, { age: 41 }],
    ['sex', { sex: 'M' }, { sex: 'F' }],
    ['status', { status: 'active' }, { status: 'withdrawn' }],
    ['source', { source: 'admin' }, { source: 'qr' }],
    ['division', { divisionId: 'd2' }, { divisionId: 'd1' }],
    ['phase', { phase: 2 }, { phase: 10 }],
    ['arrived', { arrivedAt: '2026-12-29T07:00:00.000Z' }, { arrivedAt: '2026-12-29T09:00:00.000Z' }],
  ];
  it.each(cases)('ADM-003 AC7: %s sorts both ways, and equal values follow by name', (key, low, high) => {
    const list = [player('Zuzana Malá', low), player('Adam Bielik', high), player('Boris Kučera', low)];
    expect(names(list, key, 'asc')).toEqual(['Boris Kučera', 'Zuzana Malá', 'Adam Bielik']);
    expect(names(list, key, 'desc')).toEqual(['Adam Bielik', 'Boris Kučera', 'Zuzana Malá']);
  });

  it.each([
    ['age', { age: null }],
    ['sex', { sex: null }],
    ['division', { divisionId: null }],
    ['arrived', { arrivedAt: null }],
  ] as [SortKey, Partial<AdminPlayer>][])('ADM-003 AC7: an empty %s comes last in both directions, those by name', (key, empty) => {
    const full = player('Zuzana Malá', { arrivedAt: '2026-12-29T07:00:00.000Z' });
    const list = [player('Boris Kučera', empty), full, player('Adam Bielik', empty)];
    for (const dir of ['asc', 'desc'] as const) expect(names(list, key, dir)).toEqual(['Zuzana Malá', 'Adam Bielik', 'Boris Kučera']);
  });

  it('ADM-003 AC7: a row with no attendance button counts as empty, whatever time is stored', () => {
    const time = '2026-12-29T07:00:00.000Z';
    const list = [player('Adam Bielik', { status: 'withdrawn', arrivedAt: time }), player('Zuzana Malá', { arrivedAt: time })];
    expect(names(list, 'arrived', 'asc')).toEqual(['Zuzana Malá', 'Adam Bielik']);
  });
});
