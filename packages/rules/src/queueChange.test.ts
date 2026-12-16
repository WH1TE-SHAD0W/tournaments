import { describe, expect, it } from 'vitest';
import { checkQueueChange, QueueChange, QueuedMatch, QueueTable } from './queueChange';
import { createSeededRng } from './rng';
import { playerKeys, slotsOverlap } from './tableAllocation';

let n = 0;
function m(matchId: string, p1: string, p2: string): QueuedMatch {
  return { matchId, divisionId: 'd', groupId: 'g', roundIndex: 0, matchIndex: n++, player1: 0, player2: 0, player1Key: p1, player2Key: p2 };
}
// Synthetic Slovak sample names (docs/05-slovak.md) as player keys.
const [JANA, PETER, MARTINA, JURAJ, LUCIA, TOMAS] = ['jana', 'peter', 'martina', 'juraj', 'lucia', 'tomas'];

function world(): QueueTable[] {
  return [
    { tableId: 'T1', freeAtMinute: 0, queue: [m('a', JANA, PETER), m('b', MARTINA, JURAJ), m('c', LUCIA, TOMAS)] },
    { tableId: 'T2', freeAtMinute: 0, queue: [m('d', MARTINA, TOMAS), m('e', JANA, LUCIA), m('f', PETER, JURAJ)] },
  ];
}

describe('checkQueueChange (TAB-004 AC2)', () => {
  it('TAB-004 AC2: move is refused when the player would be in two matches at once, with the player and the clashing match', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', freeAtMinute: 0, queue: [m('a', JANA, PETER)] },
      { tableId: 'T2', freeAtMinute: 0, queue: [m('d', MARTINA, TOMAS), m('e', LUCIA, JURAJ)] },
    ];
    // e (Lucia, Juraj) moves to T1 index 0: slot 0, a shifts to 15; d (Martina, Tomas) at 0 shares no player. Allowed.
    expect(checkQueueChange(q, { kind: 'move', matchId: 'e', toTableId: 'T1', toIndex: 0 }).ok).toBe(true);
    const q2: QueueTable[] = [
      { tableId: 'T1', freeAtMinute: 0, queue: [m('a', JANA, PETER)] },
      { tableId: 'T2', freeAtMinute: 0, queue: [m('d', MARTINA, TOMAS), m('e', JANA, JURAJ)] },
    ];
    // e (Jana) moves to T1 index 1: slot 15, no clash; to T2 index 0: slot 0 on T2 beside a (Jana) at T1 0: clash.
    const r = checkQueueChange(q2, { kind: 'reorder', matchId: 'e', toIndex: 0 });
    expect(r).toEqual({ ok: false, reason: { code: 'player_clash', playerKey: JANA, matchId: 'e', clashingMatchId: 'a' } });
    const r2 = checkQueueChange(q2, { kind: 'move', matchId: 'e', toTableId: 'T1', toIndex: 1 });
    expect(r2.ok).toBe(true);
  });

  it('TAB-004 AC2: move is allowed when the players are free at the new slot', () => {
    const r = checkQueueChange(world(), { kind: 'move', matchId: 'c', toTableId: 'T2', toIndex: 3 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.queues[1].queue.map((x) => x.matchId)).toEqual(['d', 'e', 'f', 'c']);
  });

  it('TAB-004 AC2: reorder is refused when it lines a player up against another table', () => {
    // Moving e (Jana, Lucia) on T2 to the front puts Jana at minute 0 against a (Jana) on T1.
    const r = checkQueueChange(world(), { kind: 'reorder', matchId: 'e', toIndex: 0 });
    expect(r).toMatchObject({ ok: false, reason: { code: 'player_clash', playerKey: JANA, matchId: 'e', clashingMatchId: 'a' } });
  });

  it('TAB-004 AC2: reorder is allowed when nobody clashes', () => {
    const r = checkQueueChange(world(), { kind: 'reorder', matchId: 'c', toIndex: 2 });
    expect(r.ok).toBe(true);
  });

  it('TAB-004 AC2: swap is allowed when both matches land on free players', () => {
    expect(checkQueueChange(world(), { kind: 'swap', matchId: 'b', otherMatchId: 'd' }).ok).toBe(true);
  });

  it('TAB-004 AC2: swap is refused with the clashing match named', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', freeAtMinute: 0, queue: [m('a', JANA, PETER), m('x', LUCIA, TOMAS)] },
      { tableId: 'T2', freeAtMinute: 0, queue: [m('y', MARTINA, JURAJ), m('z', LUCIA, MARTINA)] },
    ];
    // z (Lucia, Martina) <-> a: z lands at T1 0 while y (Martina) plays at T2 0.
    const r = checkQueueChange(q, { kind: 'swap', matchId: 'z', otherMatchId: 'a' });
    expect(r).toEqual({ ok: false, reason: { code: 'player_clash', playerKey: MARTINA, matchId: 'z', clashingMatchId: 'y' } });
  });

  it('TAB-004 AC2: an overlap the change leaves untouched does not block an unrelated change', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', freeAtMinute: 0, queue: [m('a', JANA, PETER), m('x', MARTINA, JURAJ)] },
      { tableId: 'T2', freeAtMinute: 0, queue: [m('b', JANA, LUCIA)] }, // pre-existing clash a/b at minute 0
      { tableId: 'T3', freeAtMinute: 0, queue: [m('c', TOMAS, LUCIA)] },
    ];
    // Moving x to the end of T3 touches none of a, b, c slots.
    expect(checkQueueChange(q, { kind: 'move', matchId: 'x', toTableId: 'T3', toIndex: 1 }).ok).toBe(true);
    // A moved match that still clashes is refused: moving a (Jana) within T1 to index 1 keeps Jana against b? a moves to 15, no longer clashes.
    expect(checkQueueChange(q, { kind: 'reorder', matchId: 'a', toIndex: 1 }).ok).toBe(true);
    // Moving a to T3 index 0 shifts c to 15 and puts Jana at 0 against b: still clashing -> refused.
    const r = checkQueueChange(q, { kind: 'move', matchId: 'a', toTableId: 'T3', toIndex: 0 });
    expect(r).toMatchObject({ ok: false, reason: { code: 'player_clash', playerKey: JANA } });
  });

  it('TAB-004 AC2: invalid changes get reason codes', () => {
    const q = world();
    q[0] = { ...q[0], inPlay: m('p', JANA, JURAJ) };
    const code = (c: QueueChange) => {
      const r = checkQueueChange(q, c);
      return r.ok ? 'ok' : r.reason.code;
    };
    expect(code({ kind: 'move', matchId: 'nope', toTableId: 'T1', toIndex: 0 })).toBe('unknown_match');
    expect(code({ kind: 'move', matchId: 'a', toTableId: 'T9', toIndex: 0 })).toBe('unknown_table');
    expect(code({ kind: 'move', matchId: 'c', toTableId: 'T2', toIndex: 4 })).toBe('position_out_of_range');
    expect(code({ kind: 'reorder', matchId: 'a', toIndex: -1 })).toBe('position_out_of_range');
    expect(code({ kind: 'reorder', matchId: 'p', toIndex: 0 })).toBe('match_in_play');
    expect(code({ kind: 'swap', matchId: 'a', otherMatchId: 'p' })).toBe('match_in_play');
    expect(code({ kind: 'swap', matchId: 'a', otherMatchId: 'a' })).toBe('same_match');
    expect(code({ kind: 'swap', matchId: 'a', otherMatchId: 'nope' })).toBe('unknown_match');
  });

  it('TAB-004 AC2: a match in play blocks a queued match of the same player at the same time', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', freeAtMinute: 15, inPlay: m('p', JANA, JURAJ), queue: [m('a', PETER, LUCIA)] },
      { tableId: 'T2', freeAtMinute: 0, queue: [m('b', JANA, MARTINA)] },
    ];
    // p (Jana) plays 0-15 on T1 and b (Jana) at T2 0 already overlaps it; that untouched overlap does not block moving a.
    expect(checkQueueChange(q, { kind: 'move', matchId: 'a', toTableId: 'T2', toIndex: 1 }).ok).toBe(true);
  });

  it('TAB-004 AC2: does not mutate its input', () => {
    const q = world();
    const copy = JSON.parse(JSON.stringify(q));
    checkQueueChange(q, { kind: 'move', matchId: 'c', toTableId: 'T2', toIndex: 0 });
    checkQueueChange(q, { kind: 'swap', matchId: 'a', otherMatchId: 'f' });
    expect(JSON.parse(JSON.stringify(q))).toEqual(copy);
  });

  it('TAB-004 AC2: property: an accepted change never adds an overlap (seeded)', () => {
    const pairs = (qs: readonly QueueTable[]) => {
      const slots: { id: string; keys: string[]; s: number }[] = [];
      for (const t of qs) t.queue.forEach((x, i) => slots.push({ id: x.matchId, keys: [...playerKeys(x)], s: t.freeAtMinute + i * 15 }));
      const set = new Set<string>();
      for (const a of slots) for (const b of slots) {
        if (a.id < b.id && slotsOverlap(a.s, a.s + 15, b.s, b.s + 15) && a.keys.some((k) => b.keys.includes(k))) set.add(`${a.id}|${b.id}`);
      }
      return set;
    };
    const rng = createSeededRng(2026);
    const pick = (k: number) => Math.floor(rng.next() * k);
    let accepted = 0;
    let refused = 0;
    for (let iter = 0; iter < 400; iter++) {
      const players = Array.from({ length: 8 }, (_, i) => `p${i}`);
      const tables: QueueTable[] = ['T1', 'T2', 'T3'].map((tableId, ti) => ({
        tableId,
        freeAtMinute: pick(2) * 15,
        queue: Array.from({ length: pick(4) + 1 }, (_, j) => {
          const a = pick(8);
          const b = (a + 1 + pick(7)) % 8;
          return m(`${tableId}-${j}-${ti}`, players[a], players[b]);
        }),
      }));
      const ids = tables.flatMap((t) => t.queue.map((x) => x.matchId));
      const id = () => ids[pick(ids.length)];
      const kind = pick(3);
      const change: QueueChange =
        kind === 0 ? { kind: 'move', matchId: id(), toTableId: tables[pick(3)].tableId, toIndex: pick(5) }
        : kind === 1 ? { kind: 'reorder', matchId: id(), toIndex: pick(5) }
        : { kind: 'swap', matchId: id(), otherMatchId: id() };
      const before = pairs(tables);
      const r = checkQueueChange(tables, change);
      if (!r.ok) { refused++; continue; }
      accepted++;
      for (const p of pairs(r.queues)) expect(before.has(p)).toBe(true);
    }
    expect(accepted).toBeGreaterThan(20);
    expect(refused).toBeGreaterThan(20);
  });
});
