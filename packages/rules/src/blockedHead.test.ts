import { describe, expect, it } from 'vitest';
import { swapBlockedHeads } from './blockedHead';
import { applyQueueChange, checkQueueChange, QueuedMatch, QueueTable } from './queueChange';
import { createSeededRng } from './rng';
import { playerKeys } from './tableAllocation';

let n = 0;
function m(matchId: string, p1: string, p2: string): QueuedMatch {
  return { matchId, divisionId: 'd', groupId: 'g', roundIndex: 0, matchIndex: n++, player1: 0, player2: 0, player1Key: p1, player2Key: p2 };
}
// Synthetic Slovak sample names (docs/05-slovak.md) as player keys.
const [JANA, PETER, MARTINA, JURAJ, LUCIA, TOMAS, ZUZANA, MICHAL] = ['jana', 'peter', 'martina', 'juraj', 'lucia', 'tomas', 'zuzana', 'michal'];
const ids = (q: readonly QueueTable[], t: string) => q.find((x) => x.tableId === t)?.queue.map((x) => x.matchId);

describe('swapBlockedHeads (RUL-013)', () => {
  it('RUL-013 AC1: a ready match from another queue takes the blocked head\'s place and the head takes its position', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [] },
      { tableId: 'T2', queue: [m('h', JANA, LUCIA), m('x', MARTINA, JURAJ)] }, // head blocked: Jana in play
      { tableId: 'T3', queue: [m('r', TOMAS, ZUZANA), m('y', MICHAL, 'w')] },
    ];
    const r = swapBlockedHeads(q);
    expect(r.tables.find((t) => t.tableId === 'T2')).toEqual({ tableId: 'T2', status: 'swapped', blockedMatchId: 'h', readyMatchId: 'y', fromTableId: 'T3' });
  });

  it('RUL-013 AC1: a ready match from the position after the heads is taken and the blocked head moves to that position', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [m('z', 'u', 'v')] },
      { tableId: 'T2', queue: [m('h', JANA, LUCIA), m('x', MARTINA, JURAJ)] },
      { tableId: 'T3', queue: [m('r', TOMAS, ZUZANA), m('y', MICHAL, 'w')] },
    ];
    const r = swapBlockedHeads(q);
    expect(ids(r.queues, 'T2')).toEqual(['z', 'x']); // z at start 15 is the earliest slot
    expect(ids(r.queues, 'T1')).toEqual(['h']);
  });

  it('RUL-013 AC1: a match in `keep` is never taken as the ready match, and a blocked head in `keep` stays blocked', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [] },
      { tableId: 'T2', queue: [m('h', JANA, LUCIA), m('x', MARTINA, JURAJ)] },
      { tableId: 'T3', queue: [m('r', TOMAS, ZUZANA), m('y', MICHAL, 'w')] },
    ];
    const kept = swapBlockedHeads(q, undefined, new Set(['y']));
    expect(kept.tables.find((t) => t.tableId === 'T2')).toMatchObject({ status: 'blocked', matchId: 'h' });
    expect(ids(kept.queues, 'T3')).toEqual(['r', 'y']);
    const keptHead = swapBlockedHeads(q, undefined, new Set(['h']));
    expect(keptHead.tables.find((t) => t.tableId === 'T2')).toMatchObject({ status: 'blocked', matchId: 'h' });
    expect(ids(keptHead.queues, 'T2')).toEqual(['h', 'x']);
  });

  it('RUL-013 AC1: the input is not changed', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [] },
      { tableId: 'T2', queue: [m('h', JANA, LUCIA)] },
      { tableId: 'T3', queue: [m('r', TOMAS, ZUZANA), m('y', MICHAL, 'w')] },
    ];
    const copy = JSON.parse(JSON.stringify(q));
    swapBlockedHeads(q);
    expect(JSON.parse(JSON.stringify(q))).toEqual(copy);
  });

  it('RUL-013 AC1: the head of another table that can start now is never taken, and the result does not depend on the order of the tables', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [] },
      { tableId: 'T2', queue: [m('h', JANA, LUCIA)] },
      { tableId: 'T3', queue: [m('r', TOMAS, ZUZANA)] }, // ready, but a head that starts now
    ];
    const r = swapBlockedHeads(q);
    expect(r.tables.find((t) => t.tableId === 'T2')?.status).toBe('blocked');
    const forward = swapBlockedHeads(q);
    const backward = swapBlockedHeads([...q].reverse());
    expect(backward).toEqual(forward);
  });

  it('RUL-013 AC2: with no ready match the queue is left as it is and reported blocked, naming the player and the match in play', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [] },
      { tableId: 'T2', queue: [m('h', LUCIA, JANA), m('x', PETER, MARTINA)] }, // x: Peter is in play too
    ];
    const r = swapBlockedHeads(q);
    expect(r.tables.find((t) => t.tableId === 'T2')).toEqual({ tableId: 'T2', status: 'blocked', matchId: 'h', playerKey: JANA, busyMatchId: 'p', cause: 'in_play' });
    expect(ids(r.queues, 'T2')).toEqual(['h', 'x']);
  });

  it('RUL-013 AC2: if every ready match would create a double-booking the queue is reported blocked', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [m('c1', TOMAS, ZUZANA)] },
      { tableId: 'T2', queue: [m('h', JANA, LUCIA)] },
      { tableId: 'T3', queue: [m('r', TOMAS, MICHAL)] }, // head now
    ];
    // c1 (Tomas, Zuzana) is ready and sits at T1 15. Taking it puts it at T2 0, beside r (Tomas) at T3 0.
    expect(checkQueueChange(q, { kind: 'swap', matchId: 'h', otherMatchId: 'c1' }).ok).toBe(false);
    const r = swapBlockedHeads(q);
    expect(r.tables.find((t) => t.tableId === 'T2')?.status).toBe('blocked');
  });

  it('RUL-013 AC1: skips a table out of service, an empty queue and a table with a match in play', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [m('a', JANA, MARTINA)] },
      { tableId: 'T2', outOfService: true, queue: [m('b', JANA, LUCIA)] },
      { tableId: 'T3', queue: [] },
    ];
    const r = swapBlockedHeads(q);
    expect(r.tables).toEqual([
      { tableId: 'T1', status: 'skipped', reason: 'table_in_play' },
      { tableId: 'T2', status: 'skipped', reason: 'out_of_service' },
      { tableId: 'T3', status: 'skipped', reason: 'empty_queue' },
    ]);
  });

  it('RUL-013 AC3: several blocked heads never use a match twice', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [m('only', TOMAS, ZUZANA)] },
      { tableId: 'T2', queue: [m('h2', JANA, LUCIA)] },
      { tableId: 'T3', queue: [m('h3', PETER, MARTINA)] },
    ];
    const r = swapBlockedHeads(q);
    expect(r.tables.find((t) => t.tableId === 'T2')).toMatchObject({ status: 'swapped', readyMatchId: 'only' });
    expect(r.tables.find((t) => t.tableId === 'T3')).toMatchObject({ status: 'blocked', matchId: 'h3' });
  });

  it('RUL-013 AC3: ties go to the lowest table id then the earliest position', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [] },
      { tableId: 'T2', queue: [m('h', JANA, LUCIA)] },
      { tableId: 'T3', inPlay: m('p3', 'q1', 'q2'), queue: [m('k3', 'a3', 'b3')] },
      { tableId: 'T4', inPlay: m('p4', 'q3', 'q4'), queue: [m('k4', 'a4', 'b4')] },
    ];
    const r = swapBlockedHeads([...q].reverse());
    expect(r.tables.find((t) => t.tableId === 'T2')).toMatchObject({ status: 'swapped', readyMatchId: 'k3', fromTableId: 'T3' });
  });

  it('RUL-013 AC3: a match in an out-of-service table is never taken, so a blocked match is not moved onto it', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [] },
      { tableId: 'T2', queue: [m('h', JANA, LUCIA)] },
      { tableId: 'T3', outOfService: true, queue: [m('o1', TOMAS, ZUZANA), m('o2', MICHAL, 'w')] },
    ];
    const r = swapBlockedHeads(q);
    expect(r.tables.find((t) => t.tableId === 'T2')).toMatchObject({ status: 'blocked', matchId: 'h' });
    expect(ids(r.queues, 'T3')).toEqual(['o1', 'o2']);
  });

  it('RUL-013 AC3: two heads that start now and share a player: the lower table id keeps it, the other is swapped', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', queue: [m('a', JANA, PETER)] },
      { tableId: 'T2', queue: [m('b', JANA, LUCIA)] },
      { tableId: 'T3', inPlay: m('p', 'q1', 'q2'), queue: [m('c', MARTINA, TOMAS)] },
    ];
    const r = swapBlockedHeads(q);
    expect(r.tables.find((t) => t.tableId === 'T1')?.status).toBe('ready');
    expect(r.tables.find((t) => t.tableId === 'T2')).toMatchObject({ status: 'swapped', blockedMatchId: 'b', readyMatchId: 'c' });
  });

  it('RUL-013 AC3: a head that loses a shared player and has no ready match is blocked, naming the other head, not a match in play', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', queue: [m('a', JANA, PETER)] },
      { tableId: 'T2', queue: [m('b', LUCIA, JANA)] },
    ];
    const r = swapBlockedHeads(q);
    expect(r.tables.find((t) => t.tableId === 'T2')).toEqual({ tableId: 'T2', status: 'blocked', matchId: 'b', playerKey: JANA, busyMatchId: 'a', cause: 'head_clash' });
    expect(ids(r.queues, 'T2')).toEqual(['b']);
  });

  it('RUL-013 AC3: a head that is already called wins the shared player over a lower table id', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', queue: [m('a', JANA, PETER)] },
      { tableId: 'T2', queue: [{ ...m('b', JANA, LUCIA), called: true }] },
    ];
    const r = swapBlockedHeads(q);
    expect(r.tables.find((t) => t.tableId === 'T2')?.status).toBe('ready');
    expect(r.tables.find((t) => t.tableId === 'T1')).toMatchObject({ status: 'blocked', matchId: 'a', busyMatchId: 'b', cause: 'head_clash' });
  });

  it('RUL-013 AC3: a called head blocked by a match in play claims nobody, so another head keeps its player', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [] },
      { tableId: 'T2', queue: [{ ...m('c', JANA, MARTINA), called: true }] }, // blocked: Jana in play
      { tableId: 'T3', queue: [m('d', MARTINA, TOMAS)] }, // shares Martina with c, which claims nobody
    ];
    const r = swapBlockedHeads(q);
    expect(r.tables.find((t) => t.tableId === 'T3')?.status).toBe('ready');
    expect(r.tables.find((t) => t.tableId === 'T2')).toMatchObject({ status: 'blocked', cause: 'in_play' });
  });

  it('RUL-013 AC1: a swap clears the called flag on both matches it moves', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [] },
      { tableId: 'T2', queue: [{ ...m('h', JANA, LUCIA), called: true }] },
      { tableId: 'T3', inPlay: m('p3', 'q1', 'q2'), queue: [{ ...m('r', TOMAS, ZUZANA), called: true }] },
    ];
    const r = swapBlockedHeads(q);
    expect(r.tables.find((t) => t.tableId === 'T2')).toMatchObject({ status: 'swapped', readyMatchId: 'r' });
    const flat = r.queues.flatMap((t) => t.queue);
    expect(flat.find((x) => x.matchId === 'h')?.called).toBe(false);
    expect(flat.find((x) => x.matchId === 'r')?.called).toBe(false);
  });

  it('RUL-013 AC1, AC2: property: swaps never double-book heads, lose or duplicate matches, and blocked means no allowed match (seeded, brute force)', () => {
    const rng = createSeededRng(225);
    const pick = (k: number) => Math.floor(rng.next() * k);
    const counts = { swapped: 0, blocked: 0, ready: 0 };
    for (let iter = 0; iter < 500; iter++) {
      const keys = Array.from({ length: 8 }, (_, i) => `p${i}`);
      const mk = (id: string) => {
        const a = pick(8);
        return { ...m(id, keys[a], keys[(a + 1 + pick(7)) % 8]), called: pick(4) === 0 };
      };
      const tables: QueueTable[] = ['T1', 'T2', 'T3', 'T4'].map((tableId) => ({
        tableId,
        outOfService: pick(6) === 0,
        inPlay: pick(3) === 0 ? mk(`${tableId}-play`) : undefined,
        queue: Array.from({ length: pick(4) }, (_, j) => mk(`${tableId}-${j}`)),
      }));
      const input = pick(2) === 0 ? tables : [...tables].reverse();
      const r = swapBlockedHeads(input);

      // Nothing lost or duplicated.
      const all = (qs: readonly QueueTable[]) => qs.flatMap((t) => [...(t.inPlay ? [t.inPlay.matchId] : []), ...t.queue.map((x) => x.matchId)]).sort();
      expect(all(r.queues)).toEqual(all(tables));

      // Replay the outcomes in table order with a brute force.
      const busy = new Map<string, string>();
      for (const t of tables) if (t.inPlay) for (const k of playerKeys(t.inPlay)) if (!busy.has(k)) busy.set(k, t.inPlay.matchId);
      const inPlayBusy = (x: QueuedMatch) => playerKeys(x).some((k) => busy.has(k));
      const startsNow = (x: QueueTable) => !x.outOfService && !x.inPlay && x.queue.length > 0;
      let state: readonly QueueTable[] = [...tables].sort((a, b) => (a.tableId < b.tableId ? -1 : 1));
      // Expected ready heads: not blocked by play; called first, then table id; a head sharing a player with
      // one already taken is blocked.
      const claimed = new Map<string, string>();
      const expectBlocked = new Map<string, 'in_play' | 'head_clash'>();
      const headTables = state.filter(startsNow);
      for (const t of headTables) if (inPlayBusy(t.queue[0])) expectBlocked.set(t.tableId, 'in_play');
      for (const wantCalled of [true, false]) {
        for (const t of headTables) {
          const h = t.queue[0];
          if (expectBlocked.has(t.tableId) || Boolean(h.called) !== wantCalled) continue;
          if (playerKeys(h).some((k) => claimed.has(k))) expectBlocked.set(t.tableId, 'head_clash');
          else for (const k of playerKeys(h)) claimed.set(k, h.matchId);
        }
      }
      for (const o of r.tables) {
        const t = state.find((x) => x.tableId === o.tableId) as QueueTable;
        if (o.status === 'skipped') continue;
        const head = t.queue[0];
        if (o.status === 'ready') {
          counts.ready++;
          expect(expectBlocked.has(o.tableId)).toBe(false);
          continue;
        }
        expect(expectBlocked.has(o.tableId)).toBe(true);
        const headsNow = new Set(state.filter(startsNow).map((x) => x.queue[0].matchId));
        const allowed = state
          .filter((x) => x.tableId !== t.tableId && !x.outOfService)
          .flatMap((x) => x.queue)
          .filter((x) => !headsNow.has(x.matchId) && !inPlayBusy(x) && !playerKeys(x).some((k) => claimed.has(k)))
          .filter((x) => checkQueueChange(state, { kind: 'swap', matchId: head.matchId, otherMatchId: x.matchId }).ok)
          .map((x) => x.matchId);
        if (o.status === 'blocked') {
          counts.blocked++;
          expect(allowed).toEqual([]);
          expect(o.matchId).toBe(head.matchId);
          expect(o.cause).toBe(expectBlocked.get(o.tableId));
          if (o.cause === 'in_play') expect(busy.get(o.playerKey)).toBe(o.busyMatchId);
          else expect(claimed.get(o.playerKey)).toBe(o.busyMatchId);
        } else {
          counts.swapped++;
          expect(allowed).toContain(o.readyMatchId);
          const taken = state.find((x) => x.queue.some((y) => y.matchId === o.readyMatchId)) as QueueTable;
          expect(taken.outOfService).toBeFalsy();
          const readyMatch = taken.queue.find((y) => y.matchId === o.readyMatchId) as QueuedMatch;
          const applied = applyQueueChange(state, { kind: 'swap', matchId: o.blockedMatchId, otherMatchId: o.readyMatchId });
          expect(applied.ok).toBe(true);
          if (applied.ok) {
            state = applied.queues.map((x) => ({ ...x, queue: x.queue.map((y) => (y.matchId === o.blockedMatchId || y.matchId === o.readyMatchId ? { ...y, called: false } : y)) }));
          }
          for (const k of playerKeys(readyMatch)) claimed.set(k, readyMatch.matchId);
        }
      }
      expect(r.queues).toEqual(state);

      // No player is in two ready or swapped heads that start now, including clashes that existed before.
      const outcomeOf = new Map(r.tables.map((o) => [o.tableId, o.status]));
      const seen = new Set<string>();
      for (const t of r.queues.filter(startsNow)) {
        if (outcomeOf.get(t.tableId) === 'blocked') continue;
        for (const k of playerKeys(t.queue[0])) {
          expect(seen.has(k)).toBe(false);
          expect(busy.has(k)).toBe(false);
          seen.add(k);
        }
      }
    }
    expect(counts.swapped).toBeGreaterThan(30);
    expect(counts.blocked).toBeGreaterThan(30);
    expect(counts.ready).toBeGreaterThan(30);
  });
});
