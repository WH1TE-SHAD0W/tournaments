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
    expect(r.tables.find((t) => t.tableId === 'T2')).toEqual({ tableId: 'T2', status: 'blocked', matchId: 'h', playerKey: JANA, busyMatchId: 'p' });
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

  it('RUL-013 AC1: several blocked heads never use a match twice', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [m('only', TOMAS, ZUZANA)] },
      { tableId: 'T2', queue: [m('h2', JANA, LUCIA)] },
      { tableId: 'T3', queue: [m('h3', PETER, MARTINA)] },
    ];
    const r = swapBlockedHeads(q);
    expect(r.tables.find((t) => t.tableId === 'T2')).toMatchObject({ status: 'swapped', readyMatchId: 'only' });
    expect(r.tables.find((t) => t.tableId === 'T3')).toMatchObject({ status: 'blocked', matchId: 'h3' });
  });

  it('RUL-013 AC1: ties go to the lowest table id then the earliest position', () => {
    const q: QueueTable[] = [
      { tableId: 'T1', inPlay: m('p', JANA, PETER), queue: [] },
      { tableId: 'T2', queue: [m('h', JANA, LUCIA)] },
      { tableId: 'T3', inPlay: m('p3', 'q1', 'q2'), queue: [m('k3', 'a3', 'b3')] },
      { tableId: 'T4', inPlay: m('p4', 'q3', 'q4'), queue: [m('k4', 'a4', 'b4')] },
    ];
    const r = swapBlockedHeads([...q].reverse());
    expect(r.tables.find((t) => t.tableId === 'T2')).toMatchObject({ status: 'swapped', readyMatchId: 'k3', fromTableId: 'T3' });
  });

  it('RUL-013 AC1, AC2: property: swaps never double-book heads, lose or duplicate matches, and blocked means no allowed match (seeded, brute force)', () => {
    const rng = createSeededRng(225);
    const pick = (k: number) => Math.floor(rng.next() * k);
    const counts = { swapped: 0, blocked: 0, ready: 0 };
    for (let iter = 0; iter < 500; iter++) {
      const keys = Array.from({ length: 8 }, (_, i) => `p${i}`);
      const mk = (id: string) => {
        const a = pick(8);
        return m(id, keys[a], keys[(a + 1 + pick(7)) % 8]);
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
      const isBusy = (x: QueuedMatch) => playerKeys(x).some((k) => busy.has(k));
      let state: readonly QueueTable[] = [...tables].sort((a, b) => (a.tableId < b.tableId ? -1 : 1));
      for (const o of r.tables) {
        const t = state.find((x) => x.tableId === o.tableId) as QueueTable;
        if (o.status === 'skipped') continue;
        const head = t.queue[0];
        if (o.status === 'ready') {
          counts.ready++;
          expect(isBusy(head)).toBe(false);
          continue;
        }
        expect(isBusy(head)).toBe(true);
        const headsNow = new Set(state.filter((x) => !x.outOfService && !x.inPlay && x.queue.length > 0).map((x) => x.queue[0].matchId));
        const allowed = state
          .filter((x) => x.tableId !== t.tableId)
          .flatMap((x) => x.queue)
          .filter((x) => !headsNow.has(x.matchId) && !isBusy(x))
          .filter((x) => checkQueueChange(state, { kind: 'swap', matchId: head.matchId, otherMatchId: x.matchId }).ok)
          .filter((x) => !state.some((o) => o.tableId !== t.tableId && !o.outOfService && !o.inPlay && o.queue.length > 0 && playerKeys(o.queue[0]).some((k) => playerKeys(x).includes(k))))
          .map((x) => x.matchId);
        if (o.status === 'blocked') {
          counts.blocked++;
          expect(allowed).toEqual([]);
          expect(o.matchId).toBe(head.matchId);
          expect(busy.get(o.playerKey)).toBe(o.busyMatchId);
        } else {
          counts.swapped++;
          expect(allowed).toContain(o.readyMatchId);
          const applied = applyQueueChange(state, { kind: 'swap', matchId: o.blockedMatchId, otherMatchId: o.readyMatchId });
          expect(applied.ok).toBe(true);
          if (applied.ok) state = applied.queues;
        }
      }
      expect(ids(state, 'T1')).toEqual(ids(r.queues, 'T1'));
      expect(r.queues).toEqual(state);

      // No head that starts now is blocked unless reported, and no player is in two head matches
      // that was not already so.
      const headsOf = (qs: readonly QueueTable[]) => qs.filter((x) => !x.outOfService && !x.inPlay && x.queue.length > 0).map((x) => x.queue[0]);
      const clashing = (hs: QueuedMatch[]) => {
        const s = new Set<string>();
        for (let i = 0; i < hs.length; i++) for (let j = i + 1; j < hs.length; j++) {
          if (playerKeys(hs[i]).some((k) => playerKeys(hs[j]).includes(k))) s.add([hs[i].matchId, hs[j].matchId].sort().join('|'));
        }
        return s;
      };
      const beforeHeads = clashing(headsOf(tables));
      for (const c of clashing(headsOf(r.queues))) expect(beforeHeads.has(c)).toBe(true);
    }
    expect(counts.swapped).toBeGreaterThan(30);
    expect(counts.blocked).toBeGreaterThan(30);
    expect(counts.ready).toBeGreaterThan(30);
  });
});
