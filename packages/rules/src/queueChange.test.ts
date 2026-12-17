import { describe, expect, it } from 'vitest';
import { applyQueueChange, checkQueueChange, queueSlots, QueueChange, QueuedMatch, QueueTable } from './queueChange';
import { createSeededRng } from './rng';
import { allocateMatchesToTables, playerKeys, slotsOverlap } from './tableAllocation';

let n = 0;
function m(matchId: string, p1: string, p2: string): QueuedMatch {
  return { matchId, divisionId: 'd', groupId: 'g', roundIndex: 0, matchIndex: n++, player1: 0, player2: 0, player1Key: p1, player2Key: p2 };
}
// Synthetic Slovak sample names (docs/05-slovak.md) as player keys.
const [JANA, PETER, MARTINA, JURAJ, LUCIA, TOMAS] = ['jana', 'peter', 'martina', 'juraj', 'lucia', 'tomas'];

function world(): QueueTable[] {
  return [
    { tableId: 'T1', queue: [m('a', JANA, PETER), m('b', MARTINA, JURAJ), m('c', LUCIA, TOMAS)] },
    { tableId: 'T2', queue: [m('d', MARTINA, TOMAS), m('e', JANA, LUCIA), m('f', PETER, JURAJ)] },
  ];
}

const code = (qs: readonly QueueTable[], c: QueueChange) => {
  const r = checkQueueChange(qs, c);
  return r.ok ? 'ok' : r.reason.code;
};

describe('checkQueueChange (TAB-004 AC2)', () => {
  it('TAB-004 AC2: move is refused when it creates a double-booking, naming the player and the clashing match', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', queue: [m('a', JANA, PETER)] },
      { tableId: 'T2', queue: [m('d', MARTINA, TOMAS), m('e', JANA, JURAJ)] },
      { tableId: 'T3', queue: [] },
    ];
    // e (Jana) is at T2 15; on the empty T3 it would play at 0, while a (Jana) plays at T1 0.
    const r = checkQueueChange(q, { kind: 'move', matchId: 'e', toTableId: 'T3', toIndex: 0 });
    expect(r).toEqual({ ok: false, reason: { code: 'player_clash', playerKey: JANA, matchId: 'e', clashingMatchId: 'a' } });
  });

  it('TAB-004 AC2: move is allowed when the players are free at the new slot', () => {
    const r = checkQueueChange(world(), { kind: 'move', matchId: 'c', toTableId: 'T2', toIndex: 3 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.queues[1].queue.map((x) => x.matchId)).toEqual(['d', 'e', 'f', 'c']);
  });

  it('TAB-004 AC2: reorder is refused when it lines a player up against another table', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', queue: [m('a', JANA, PETER)] },
      { tableId: 'T2', queue: [m('d', MARTINA, TOMAS), m('e', JANA, JURAJ)] },
    ];
    const r = checkQueueChange(q, { kind: 'reorder', matchId: 'e', toIndex: 0 });
    expect(r).toEqual({ ok: false, reason: { code: 'player_clash', playerKey: JANA, matchId: 'e', clashingMatchId: 'a' } });
  });

  it('TAB-004 AC2: reorder is allowed when nobody clashes, and really changes the order', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', queue: [m('a', JANA, PETER), m('b', MARTINA, JURAJ)] },
      { tableId: 'T2', queue: [m('d', LUCIA, TOMAS)] },
    ];
    const r = checkQueueChange(q, { kind: 'reorder', matchId: 'b', toIndex: 0 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.queues[0].queue.map((x) => x.matchId)).toEqual(['b', 'a']);
  });

  it('TAB-004 AC2: swap is allowed when both matches land on free players', () => {
    expect(checkQueueChange(world(), { kind: 'swap', matchId: 'b', otherMatchId: 'd' }).ok).toBe(true);
  });

  it('TAB-004 AC2: swap is refused with the clashing match named', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', queue: [m('a', JANA, PETER), m('x', LUCIA, TOMAS)] },
      { tableId: 'T2', queue: [m('y', MARTINA, JURAJ), m('z', LUCIA, MARTINA)] },
    ];
    // z (Lucia, Martina) <-> a: z lands at T1 0 while y (Martina) plays at T2 0.
    const r = checkQueueChange(q, { kind: 'swap', matchId: 'z', otherMatchId: 'a' });
    expect(r).toEqual({ ok: false, reason: { code: 'player_clash', playerKey: MARTINA, matchId: 'z', clashingMatchId: 'y' } });
  });

  it('TAB-004 AC2: an overlap that already existed does not block a change that leaves, moves or reduces it', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', queue: [m('a', JANA, PETER), m('x', MARTINA, JURAJ)] },
      { tableId: 'T2', queue: [m('b', JANA, LUCIA)] }, // a/b overlap at 0 (Jana)
      { tableId: 'T3', queue: [m('c', TOMAS, LUCIA)] }, // b/c overlap at 0 (Lucia)
    ];
    // Unrelated change leaves both overlaps as they were.
    expect(code(q, { kind: 'move', matchId: 'x', toTableId: 'T3', toIndex: 1 })).toBe('ok');
    // Moving a to the front of T3 keeps the a/b overlap (it existed) and removes b/c.
    expect(code(q, { kind: 'move', matchId: 'a', toTableId: 'T3', toIndex: 0 })).toBe('ok');
    // Resolving an overlap is allowed.
    expect(code(q, { kind: 'reorder', matchId: 'a', toIndex: 1 })).toBe('ok');
  });

  it('TAB-004 AC2: a refused clash names a pair that overlaps after the change and did not before', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', queue: [m('a', JANA, PETER)] },
      { tableId: 'T2', queue: [m('b', JANA, LUCIA), m('g', MARTINA, TOMAS)] }, // a/b already overlap
      { tableId: 'T3', queue: [m('h', JURAJ, TOMAS)] },
      { tableId: 'T4', queue: [] },
    ];
    // g (Martina, Tomas) is at T2 15; on the empty T4 it plays at 0 beside h (Tomas) at T3 0: a new pair, refused even though a/b exists.
    const r = checkQueueChange(q, { kind: 'move', matchId: 'g', toTableId: 'T4', toIndex: 0 });
    expect(r).toEqual({ ok: false, reason: { code: 'player_clash', playerKey: TOMAS, matchId: 'g', clashingMatchId: 'h' } });
  });

  it('TAB-004 AC2: when a following match shifts into a clash, matchId names the match whose slot changed', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', queue: [m('b', JANA, MARTINA)] }, // stays at T1 0
      { tableId: 'T2', queue: [m('x', LUCIA, TOMAS), m('y', JANA, PETER)] },
      { tableId: 'T3', queue: [] },
    ];
    // x leaves T2, so y shifts from 15 to 0 and meets b (Jana) at T1 0. b is first in table order but did not move.
    const r = checkQueueChange(q, { kind: 'move', matchId: 'x', toTableId: 'T3', toIndex: 0 });
    expect(r).toEqual({ ok: false, reason: { code: 'player_clash', playerKey: JANA, matchId: 'y', clashingMatchId: 'b' } });
  });

  it('TAB-004 AC2: when both matches of a new clash moved, matchId is the match the admin moved', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', queue: [m('x', JANA, TOMAS), m('y', JANA, PETER)] },
      { tableId: 'T2', queue: [m('w', LUCIA, MARTINA)] },
    ];
    // x moves to T2 0, y shifts to T1 0: both moved, Jana in both. y comes first in table order.
    const r = checkQueueChange(q, { kind: 'move', matchId: 'x', toTableId: 'T2', toIndex: 0 });
    expect(r).toEqual({ ok: false, reason: { code: 'player_clash', playerKey: JANA, matchId: 'x', clashingMatchId: 'y' } });
  });

  it('TAB-004 AC2: invalid changes get reason codes', () => {
    const q = world();
    q[0] = { ...q[0], inPlay: m('p', JANA, JURAJ) };
    expect(code(q, { kind: 'move', matchId: 'nope', toTableId: 'T1', toIndex: 0 })).toBe('unknown_match');
    expect(code(q, { kind: 'move', matchId: 'a', toTableId: 'T9', toIndex: 0 })).toBe('unknown_table');
    expect(code(q, { kind: 'move', matchId: 'c', toTableId: 'T2', toIndex: 4 })).toBe('position_out_of_range');
    expect(code(q, { kind: 'reorder', matchId: 'a', toIndex: -1 })).toBe('position_out_of_range');
    expect(code(q, { kind: 'reorder', matchId: 'p', toIndex: 0 })).toBe('match_in_play');
    expect(code(q, { kind: 'swap', matchId: 'a', otherMatchId: 'p' })).toBe('match_in_play');
    expect(code(q, { kind: 'swap', matchId: 'a', otherMatchId: 'a' })).toBe('same_match');
    expect(code(q, { kind: 'swap', matchId: 'a', otherMatchId: 'nope' })).toBe('unknown_match');
  });

  it('TAB-004 AC2: a match in play occupies the first slot, so a queued match of the same player cannot be put beside it', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, JURAJ), queue: [m('a', PETER, LUCIA)] }, // p plays 0-15, a starts at 15
      { tableId: 'T2', queue: [m('b', MARTINA, TOMAS), m('c', JANA, MARTINA)] },
    ];
    // c (Jana) to the front of T2 plays 0-15 while Jana is in play on T1.
    const r = checkQueueChange(q, { kind: 'reorder', matchId: 'c', toIndex: 0 });
    expect(r).toEqual({ ok: false, reason: { code: 'player_clash', playerKey: JANA, matchId: 'c', clashingMatchId: 'p' } });
    // Behind b it starts at 15, after p ends.
    expect(code(q, { kind: 'reorder', matchId: 'c', toIndex: 1 })).toBe('ok');
    // The first queued match on the table with a match in play starts at 15, not 0.
    expect(queueSlots(q).find((s) => s.match.matchId === 'a')).toMatchObject({ start: 15, end: 30 });
    expect(queueSlots(q).find((s) => s.match.matchId === 'b')).toMatchObject({ start: 0, end: 15 });
  });

  it('TAB-004 AC2: queue slots equal the slots dealing uses for the same table state', () => {
    // Dealing (dealTableQueues): on each table the in-play match first, then the queue, rank * 15 minutes;
    // the table is free at (rank count) * 15.
    for (const withInPlay of [false, true]) {
      for (let queued = 0; queued <= 3; queued++) {
        const inPlay = withInPlay ? m('p', JANA, PETER) : undefined;
        const queue = Array.from({ length: queued }, (_, i) => m(`q${i}`, `x${i}`, `y${i}`));
        const table: QueueTable = { tableId: 'T1', inPlay, queue };
        const dealing = [...(inPlay ? [inPlay] : []), ...queue].map((x, rank) => ({ id: x.matchId, start: rank * 15, end: (rank + 1) * 15 }));
        const ours = queueSlots([table]).map((s) => ({ id: s.match.matchId, start: s.start, end: s.end }));
        expect(ours).toEqual(dealing);
        // A newly dealt match goes at the end of what we have as the last slot.
        const freeAt = dealing.length * 15;
        const fresh = m('new', 'u', 'v');
        const dealt = allocateMatchesToTables([fresh], [{ tableId: 'T1', freeAtMinute: freeAt }], 15);
        const lastEnd = ours.length ? ours[ours.length - 1].end : 0;
        expect(dealt.allocated[0].startMinute).toBe(lastEnd);
      }
    }
  });

  it('TAB-004 AC2: does not mutate its input', () => {
    const q = world();
    const copy = JSON.parse(JSON.stringify(q));
    checkQueueChange(q, { kind: 'move', matchId: 'c', toTableId: 'T2', toIndex: 0 });
    checkQueueChange(q, { kind: 'swap', matchId: 'a', otherMatchId: 'f' });
    expect(JSON.parse(JSON.stringify(q))).toEqual(copy);
  });

  it('TAB-004 AC2: property: an accepted change adds no overlapping pair; a refused clash names a new pair (seeded)', () => {
    // Independent slot calculation: queue starts at 15 when a match is in play on the table.
    const pairs = (qs: readonly QueueTable[]) => {
      const slots: { id: string; keys: string[]; s: number }[] = [];
      for (const t of qs) {
        const base = t.inPlay ? 15 : 0;
        if (t.inPlay) slots.push({ id: t.inPlay.matchId, keys: [...playerKeys(t.inPlay)], s: 0 });
        t.queue.forEach((x, i) => slots.push({ id: x.matchId, keys: [...playerKeys(x)], s: base + i * 15 }));
      }
      const set = new Map<string, string[]>();
      for (const a of slots) for (const b of slots) {
        if (a.id < b.id && slotsOverlap(a.s, a.s + 15, b.s, b.s + 15) && a.keys.some((k) => b.keys.includes(k))) {
          set.set(`${a.id}|${b.id}`, a.keys.filter((k) => b.keys.includes(k)));
        }
      }
      return set;
    };
    const rng = createSeededRng(2026);
    const pick = (k: number) => Math.floor(rng.next() * k);
    let accepted = 0;
    let clashes = 0;
    let otherRefusals = 0;
    for (let iter = 0; iter < 600; iter++) {
      const players = Array.from({ length: 7 }, (_, i) => `p${i}`);
      const mk = (id: string) => {
        const a = pick(7);
        return m(id, players[a], players[(a + 1 + pick(6)) % 7]);
      };
      const tables: QueueTable[] = ['T1', 'T2', 'T3'].map((tableId, ti) => ({
        tableId,
        inPlay: pick(2) === 0 ? mk(`${tableId}-play`) : undefined,
        queue: Array.from({ length: pick(4) + 1 }, (_, j) => mk(`${tableId}-${j}-${ti}`)),
      }));
      const ids = tables.flatMap((t) => [...(t.inPlay ? [t.inPlay.matchId] : []), ...t.queue.map((x) => x.matchId)]);
      const id = () => ids[pick(ids.length)];
      const kind = pick(3);
      const change: QueueChange =
        kind === 0 ? { kind: 'move', matchId: id(), toTableId: tables[pick(3)].tableId, toIndex: pick(5) }
        : kind === 1 ? { kind: 'reorder', matchId: id(), toIndex: pick(5) }
        : { kind: 'swap', matchId: id(), otherMatchId: id() };
      const before = pairs(tables);
      const r = checkQueueChange(tables, change);
      if (r.ok) {
        accepted++;
        for (const p of pairs(r.queues).keys()) expect(before.has(p)).toBe(true);
      } else if (r.reason.code === 'player_clash') {
        clashes++;
        const applied = applyQueueChange(tables, change);
        expect(applied.ok).toBe(true);
        if (!applied.ok) continue;
        const after = pairs(applied.queues);
        const key = [r.reason.matchId, r.reason.clashingMatchId].sort().join('|');
        expect(after.has(key)).toBe(true);
        expect(before.has(key)).toBe(false);
        expect(after.get(key)).toContain(r.reason.playerKey);
      } else {
        otherRefusals++;
      }
    }
    expect(accepted).toBeGreaterThan(20);
    expect(clashes).toBeGreaterThan(20);
    expect(otherRefusals).toBeGreaterThan(5);
  });
});
