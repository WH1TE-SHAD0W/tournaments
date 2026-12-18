import { describe, expect, it } from 'vitest';
import { assignGroupsToTables, takeWorkForFreeTable, GroupMatchState, TableGroupsState, GroupProgress } from './groupTables';
import { swapBlockedHeads } from './blockedHead';
import { QueuedMatch, QueueTable } from './queueChange';
import { bergerRounds } from './fixtures';

/** The matches of a group of 4 in Berger order, with player keys `<group>:p<n>`. */
function groupOf4(groupId: string): GroupMatchState[] {
  return bergerRounds(4).flat().map(([a, b], order) => ({
    matchId: `${groupId}:${a}-${b}`, groupId, order, player1Key: `${groupId}:p${a}`, player2Key: `${groupId}:p${b}`, state: 'waiting' as const,
  }));
}

describe('RUL-012 item 6: a table that runs out of matches takes work', () => {
  it('RUL-012 AC9: worked example: 3 groups of 4 on 4 tables; table 4 has none, then takes 2-3 from table 1 while 1-4 is played there', () => {
    const groups = ['G1', 'G2', 'G3'].map((groupId, i) => ({ groupId, divisionOrder: 1, groupNumber: i + 1, matchCount: 6 }));
    const assigned = assignGroupsToTables(groups, ['t1', 't2', 't3', 't4'].map((tableId) => ({ tableId })));
    expect(assigned).toEqual([
      { groupId: 'G1', tableId: 't1' },
      { groupId: 'G2', tableId: 't2' },
      { groupId: 'G3', tableId: 't3' },
    ]);

    // each table plays round 1's first match (1-4); its next two matches are queued behind it
    const matches: GroupMatchState[] = [];
    const busy: string[] = [];
    for (const [g, t] of [['G1', 't1'], ['G2', 't2'], ['G3', 't3']] as const) {
      groupOf4(g).forEach((m, i) => {
        if (i === 0) { matches.push({ ...m, state: 'in_play', tableId: t, slot: 0 }); busy.push(m.player1Key, m.player2Key); }
        else if (i <= 2) matches.push({ ...m, state: 'queued', tableId: t, slot: i });
        else matches.push(m);
      });
    }
    const tables: TableGroupsState[] = [
      { tableId: 't1', load: 6, groupIds: ['G1'] },
      { tableId: 't2', load: 6, groupIds: ['G2'] },
      { tableId: 't3', load: 6, groupIds: ['G3'] },
      { tableId: 't4', load: 0, groupIds: [] },
    ];
    const progress: GroupProgress[] = ['G1', 'G2', 'G3'].map((groupId) => ({ groupId, started: true, matchesLeft: 6 }));
    const work = takeWorkForFreeTable({ freeTableId: 't4', depth: 3, tables, groups: progress, matches, busyPlayerKeys: busy });
    // all three have 6 left: the lower table id wins; 1-4 is in play, 2-3 is free; every later match has a player of 1-4
    expect(work).toEqual({ kind: 'share_group', groupId: 'G1', fromTableId: 't1', matchIds: ['G1:2-3'] });
  });

  it('RUL-012 AC9: worked example: a table with two unstarted groups behind its current group gives the later one; never the group it plays', () => {
    const tables: TableGroupsState[] = [
      { tableId: 't1', load: 18, groupIds: ['A', 'B', 'C'] },
      { tableId: 't2', load: 0, groupIds: [] },
    ];
    const groups: GroupProgress[] = [
      { groupId: 'A', started: true, matchesLeft: 6 },
      { groupId: 'B', started: false, matchesLeft: 6 },
      { groupId: 'C', started: false, matchesLeft: 6 },
    ];
    expect(takeWorkForFreeTable({ freeTableId: 't2', depth: 3, tables, groups, matches: [], busyPlayerKeys: [] }))
      .toEqual({ kind: 'take_group', groupId: 'C', fromTableId: 't1' });

    // only the group the table plays: it is never taken whole, even when it has not started
    const onlyFirst = takeWorkForFreeTable({
      freeTableId: 't2', depth: 3, busyPlayerKeys: [], matches: [],
      tables: [{ tableId: 't1', load: 6, groupIds: ['A'] }, { tableId: 't2', load: 0, groupIds: [] }],
      groups: [{ groupId: 'A', started: false, matchesLeft: 6 }],
    });
    expect(onlyFirst).toEqual({ kind: 'none' });
  });

  it('RUL-012 AC6: a whole waiting group comes first, from the table with the highest load (ties: the lower table id)', () => {
    const tables: TableGroupsState[] = [
      { tableId: 't1', load: 12, groupIds: ['A', 'B'] },
      { tableId: 't2', load: 16, groupIds: ['C', 'D'] },
      { tableId: 't3', load: 16, groupIds: ['E', 'F'] },
      { tableId: 't4', load: 0, groupIds: [] },
    ];
    const groups: GroupProgress[] = ['A', 'B', 'C', 'D', 'E', 'F'].map((groupId) => ({ groupId, started: ['A', 'C', 'E'].includes(groupId), matchesLeft: 6 }));
    expect(takeWorkForFreeTable({ freeTableId: 't4', depth: 3, tables, groups, matches: groupOf4('A'), busyPlayerKeys: [] }))
      .toEqual({ kind: 'take_group', groupId: 'D', fromTableId: 't2' });
  });

  it('RUL-012 AC6: no group waiting: the group in play with the most matches left is shared, in Berger order, up to the depth, never called or in play', () => {
    const a = groupOf4('A').map((m, i): GroupMatchState => (i === 0 ? { ...m, state: 'called', tableId: 't1', slot: 0 } : m));
    const b = groupOf4('B').map((m, i): GroupMatchState => (i === 0 ? { ...m, state: 'in_play', tableId: 't2', slot: 0 } : i < 3 ? { ...m, state: 'queued', tableId: 't2', slot: i } : m));
    const tables: TableGroupsState[] = [
      { tableId: 't1', load: 6, groupIds: ['A'] },
      { tableId: 't2', load: 6, groupIds: ['B'] },
      { tableId: 't3', load: 0, groupIds: [] },
    ];
    const groups: GroupProgress[] = [{ groupId: 'A', started: true, matchesLeft: 5 }, { groupId: 'B', started: true, matchesLeft: 6 }];
    const busy = ['A:p1', 'A:p4', 'B:p1', 'B:p4'];
    const work = takeWorkForFreeTable({ freeTableId: 't3', depth: 1, tables, groups, matches: [...a, ...b], busyPlayerKeys: busy });
    // B has more left; 1-4 is in play, 2-3 is next and free; depth 1 stops there
    expect(work).toEqual({ kind: 'share_group', groupId: 'B', fromTableId: 't2', matchIds: ['B:2-3'] });
  });

  it('RUL-012 AC3: a shared match never puts a player in two matches at once: busy players and a same-slot match elsewhere are skipped', () => {
    // group of 5 on t1: 1-2 in play; free table t2 may take matches for its slots 0, 1, 2
    const matches: GroupMatchState[] = [
      { matchId: 'm1', groupId: 'A', order: 0, player1Key: 'p1', player2Key: 'p2', state: 'in_play', tableId: 't1', slot: 0 },
      { matchId: 'm2', groupId: 'A', order: 1, player1Key: 'p3', player2Key: 'p4', state: 'queued', tableId: 't1', slot: 1 },
      { matchId: 'm3', groupId: 'A', order: 2, player1Key: 'p1', player2Key: 'p5', state: 'queued', tableId: 't1', slot: 2 },
      { matchId: 'm4', groupId: 'A', order: 3, player1Key: 'p3', player2Key: 'p5', state: 'waiting' },
      { matchId: 'm5', groupId: 'A', order: 4, player1Key: 'p4', player2Key: 'p5', state: 'waiting' },
    ];
    const work = takeWorkForFreeTable({
      freeTableId: 't2', depth: 3, matches, busyPlayerKeys: ['p1', 'p2'],
      tables: [{ tableId: 't1', load: 5, groupIds: ['A'] }, { tableId: 't2', load: 0, groupIds: [] }],
      groups: [{ groupId: 'A', started: true, matchesLeft: 5 }],
    });
    // m2 (p3-p4) at slot 0. m3 has busy p1. m4 (p3-p5) at slot 1 is fine: nothing else stays at slot 1
    // once m2 is taken. m5 (p4-p5) would be slot 2 with m3 (p1-p5) staying at slot 2 on t1: skipped.
    expect(work).toEqual({ kind: 'share_group', groupId: 'A', fromTableId: 't1', matchIds: ['m2', 'm4'] });
  });

  it('RUL-012 AC6: the free table never empties another table\'s queue: it takes from it only while that table keeps as many as it gets', () => {
    const queued = (id: string, slot: number, p: string): GroupMatchState =>
      ({ matchId: id, groupId: 'A', order: slot, player1Key: `${p}1`, player2Key: `${p}2`, state: 'queued', tableId: 't1', slot });
    const base = {
      freeTableId: 't2', depth: 3, busyPlayerKeys: ['z1', 'z2'],
      tables: [{ tableId: 't1', load: 4, groupIds: ['A'] }, { tableId: 't2', load: 0, groupIds: [] }] as TableGroupsState[],
      groups: [{ groupId: 'A', started: true, matchesLeft: 4 }] as GroupProgress[],
    };
    const inPlay: GroupMatchState = { matchId: 'm0', groupId: 'A', order: 0, player1Key: 'z1', player2Key: 'z2', state: 'in_play', tableId: 't1', slot: 0 };
    // t1 plays m0 and has three free matches queued: t2 takes one, and t1 keeps two
    expect(takeWorkForFreeTable({ ...base, matches: [inPlay, queued('m1', 1, 'a'), queued('m2', 2, 'b'), queued('m3', 3, 'c')] }))
      .toEqual({ kind: 'share_group', groupId: 'A', fromTableId: 't1', matchIds: ['m1'] });
    // with one queued match t1 keeps it: nothing is taken
    expect(takeWorkForFreeTable({ ...base, matches: [inPlay, queued('m1', 1, 'a')] })).toEqual({ kind: 'none' });
  });

  it('RUL-012 AC6: a group with nothing that can be taken is passed over; out-of-service tables give nothing; otherwise none', () => {
    const tables: TableGroupsState[] = [
      { tableId: 't1', load: 6, groupIds: ['A'] },
      { tableId: 't2', load: 4, groupIds: ['B'] },
      { tableId: 't3', load: 12, groupIds: ['C', 'D'], outOfService: true },
      { tableId: 't4', load: 0, groupIds: [] },
    ];
    const groups: GroupProgress[] = [
      { groupId: 'A', started: true, matchesLeft: 6 },
      { groupId: 'B', started: true, matchesLeft: 4 },
      { groupId: 'C', started: true, matchesLeft: 6 },
      { groupId: 'D', started: false, matchesLeft: 6 },
    ];
    const matches: GroupMatchState[] = [
      { matchId: 'a1', groupId: 'A', order: 0, player1Key: 'x', player2Key: 'y', state: 'waiting' },
      { matchId: 'b1', groupId: 'B', order: 0, player1Key: 'u', player2Key: 'v', state: 'waiting' },
    ];
    expect(takeWorkForFreeTable({ freeTableId: 't4', depth: 3, tables, groups, matches, busyPlayerKeys: ['x'] }))
      .toEqual({ kind: 'share_group', groupId: 'B', fromTableId: 't2', matchIds: ['b1'] });
    expect(takeWorkForFreeTable({ freeTableId: 't4', depth: 3, tables, groups, matches, busyPlayerKeys: ['x', 'u'] }))
      .toEqual({ kind: 'none' });
  });
});

let n = 0;
function q(matchId: string, groupId: string, p1: string, p2: string): QueuedMatch {
  return { matchId, divisionId: 'd', groupId, roundIndex: 0, matchIndex: n++, player1: 0, player2: 0, player1Key: p1, player2Key: p2 };
}
const ids = (r: readonly QueueTable[], t: string) => r.find((x) => x.tableId === t)?.queue.map((x) => x.matchId);

describe('RUL-013 item 4: a swap keeps a group on its table', () => {
  it('RUL-013 AC4: a ready match is looked for in the blocked table\'s own queue first, earliest position', () => {
    const queues: QueueTable[] = [
      { tableId: 'T1', inPlay: q('p', 'A', 'jana', 'peter'), queue: [] },
      { tableId: 'T2', queue: [q('h', 'B', 'jana', 'lucia'), q('x', 'B', 'martina', 'juraj'), q('y', 'B', 'tomas', 'zuzana')] },
      { tableId: 'T3', queue: [q('r', 'C', 'michal', 'eva'), q('z', 'C', 'ivan', 'olga')] },
    ];
    const groupTables = new Map([['A', ['T1']], ['B', ['T2']], ['C', ['T3']]]);
    const r = swapBlockedHeads(queues, undefined, new Set(), { groupTables });
    expect(r.tables.find((t) => t.tableId === 'T2')).toEqual({ tableId: 'T2', status: 'swapped', blockedMatchId: 'h', readyMatchId: 'x', fromTableId: 'T2' });
    expect(ids(r.queues, 'T2')).toEqual(['x', 'h', 'y']);
    expect(ids(r.queues, 'T3')).toEqual(['r', 'z']);
  });

  it('RUL-013 AC4: a group match on one table is never swapped with another table: the queue is reported blocked', () => {
    const queues: QueueTable[] = [
      { tableId: 'T1', inPlay: q('p', 'A', 'jana', 'peter'), queue: [] },
      { tableId: 'T2', queue: [q('h', 'B', 'jana', 'lucia')] },
      { tableId: 'T3', queue: [q('r', 'C', 'michal', 'eva'), q('z', 'C', 'ivan', 'olga')] },
    ];
    const groupTables = new Map([['A', ['T1']], ['B', ['T2']], ['C', ['T3']]]);
    const r = swapBlockedHeads(queues, undefined, new Set(), { groupTables });
    expect(r.tables.find((t) => t.tableId === 'T2')).toMatchObject({ status: 'blocked', matchId: 'h', cause: 'in_play' });
    // without the option the earlier rule still swaps across tables
    expect(swapBlockedHeads(queues).tables.find((t) => t.tableId === 'T2')).toMatchObject({ status: 'swapped', readyMatchId: 'z', fromTableId: 'T3' });
  });

  it('RUL-013 AC4: across tables only two playoff matches, or matches of a group played on both tables', () => {
    const playoff: QueueTable[] = [
      { tableId: 'T1', inPlay: q('p', '', 'jana', 'peter'), queue: [] },
      { tableId: 'T2', queue: [q('h', '', 'jana', 'lucia')] },
      { tableId: 'T3', queue: [q('r', '', 'michal', 'eva'), q('z', '', 'ivan', 'olga')] },
    ];
    expect(swapBlockedHeads(playoff, undefined, new Set(), { groupTables: new Map() }).tables.find((t) => t.tableId === 'T2'))
      .toMatchObject({ status: 'swapped', readyMatchId: 'z', fromTableId: 'T3' });

    const shared: QueueTable[] = [
      { tableId: 'T1', inPlay: q('p', 'S', 'jana', 'peter'), queue: [] },
      { tableId: 'T2', queue: [q('h', 'S', 'jana', 'lucia')] },
      { tableId: 'T3', queue: [q('r', 'S', 'michal', 'eva'), q('z', 'S', 'ivan', 'olga')] },
    ];
    const both = new Map([['S', ['T2', 'T3']]]);
    expect(swapBlockedHeads(shared, undefined, new Set(), { groupTables: both }).tables.find((t) => t.tableId === 'T2'))
      .toMatchObject({ status: 'swapped', readyMatchId: 'z', fromTableId: 'T3' });

    // a playoff head and a group match do not cross
    const mixed: QueueTable[] = [
      { tableId: 'T1', inPlay: q('p', '', 'jana', 'peter'), queue: [] },
      { tableId: 'T2', queue: [q('h', '', 'jana', 'lucia')] },
      { tableId: 'T3', queue: [q('r', 'S', 'michal', 'eva'), q('z', 'S', 'ivan', 'olga')] },
    ];
    expect(swapBlockedHeads(mixed, undefined, new Set(), { groupTables: both }).tables.find((t) => t.tableId === 'T2'))
      .toMatchObject({ status: 'blocked' });
  });
});
