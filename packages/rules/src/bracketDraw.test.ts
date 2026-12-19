import { describe, expect, it } from 'vitest';
import { drawBracketOrder, swapBracketSeeds } from './bracketDraw.js';

const IDS = ['p1', 'p2', 'p3', 'p4', 'p5'];

describe('BRK-004 item 4: the random seed order of a bracket with no group stage', () => {
  it('BRK-004 item 4: the same seed gives the same order whatever the input order (RUL-006 item 1)', () => {
    const a = drawBracketOrder(IDS, 12345);
    expect(drawBracketOrder([...IDS].reverse(), 12345)).toEqual(a);
    expect([...a].sort()).toEqual(IDS);
  });

  it('BRK-004 item 4: different seeds give different orders, every player exactly once', () => {
    const orders = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((s) => drawBracketOrder(IDS, s).join(',')));
    expect(orders.size).toBeGreaterThan(1);
    for (const o of orders) expect(o.split(',').sort()).toEqual(IDS);
  });

  it('BRK-004 item 4: two players are both drawn', () => {
    expect(drawBracketOrder(['x', 'y'], 7).sort()).toEqual(['x', 'y']);
  });
});

describe('BRK-004 item 5: swapping the players of two seed positions', () => {
  it('BRK-004 item 5: only the two positions change', () => {
    expect(swapBracketSeeds(['a', 'b', 'c', 'd'], 1, 4)).toEqual(['d', 'b', 'c', 'a']);
  });

  it('BRK-004 item 5: a position outside the order, or the same one twice, is refused', () => {
    expect(swapBracketSeeds(['a', 'b', 'c'], 0, 2)).toBeNull();
    expect(swapBracketSeeds(['a', 'b', 'c'], 2, 4)).toBeNull();
    expect(swapBracketSeeds(['a', 'b', 'c'], 2, 2)).toBeNull();
    expect(swapBracketSeeds(['a', 'b', 'c'], 1.5, 2)).toBeNull();
  });
});
