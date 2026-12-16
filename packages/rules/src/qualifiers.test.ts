import { describe, expect, it } from 'vitest';
import { qualifiers, type RankedGroup } from './qualifiers';
import type { GroupTableRow } from './groupTable';

function row(playerId: string): GroupTableRow {
  return {
    playerId, played: 0, won: 0, lost: 0, points: 0,
    setsFor: 0, setsAgainst: 0, setsDiff: 0, pointsFor: 0, pointsAgainst: 0, pointsDiff: 0,
  };
}

/** Builds groups of the given sizes; players are named g<group>p<position>. */
function groupsOf(...sizes: number[]): RankedGroup[] {
  return sizes.map((size, g) => ({
    groupId: `G${g + 1}`,
    table: Array.from({ length: size }, (_, p) => row(`g${g + 1}p${p + 1}`)),
  }));
}

describe('qualifiers (RUL-009)', () => {
  it('RUL-009 AC1: 5 groups, top 2 per group gives 10 qualifiers', () => {
    const { qualifiers: q } = qualifiers(groupsOf(4, 4, 4, 4, 4), { perGroup: 2 });
    expect(q).toHaveLength(10);
    expect(q.filter((x) => x.position === 1)).toHaveLength(5);
    expect(q.filter((x) => x.position === 2)).toHaveLength(5);
  });

  it('RUL-009 AC1: 3 groups, top 2 per group gives 6 qualifiers', () => {
    const { qualifiers: q } = qualifiers(groupsOf(4, 4, 4), { perGroup: 2 });
    expect(q.map((x) => x.playerId)).toEqual(['g1p1', 'g2p1', 'g3p1', 'g1p2', 'g2p2', 'g3p2']);
  });

  it('RUL-009 AC1: 7 groups, top 2 per group gives 14 qualifiers', () => {
    const { qualifiers: q } = qualifiers(groupsOf(4, 4, 4, 4, 4, 4, 4), { perGroup: 2 });
    expect(q).toHaveLength(14);
  });

  it('RUL-009 AC1: a total for the division takes whole positions first and fills the rest', () => {
    const { qualifiers: q } = qualifiers(groupsOf(4, 4, 4), { total: 5 });
    expect(q.map((x) => x.playerId)).toEqual(['g1p1', 'g2p1', 'g3p1', 'g1p2', 'g2p2']);
  });

  it('RUL-009 AC1: a total larger than the player count returns everyone', () => {
    const { qualifiers: q } = qualifiers(groupsOf(3, 2), { total: 50 });
    expect(q).toHaveLength(5);
  });

  it('RUL-009 AC1: a group smaller than the per-group count gives all its players', () => {
    const { qualifiers: q } = qualifiers(groupsOf(4, 1), { perGroup: 2 });
    expect(q.map((x) => x.playerId)).toEqual(['g1p1', 'g2p1', 'g1p2']);
  });

  it('RUL-009 AC1: rejects a negative or fractional count', () => {
    expect(() => qualifiers(groupsOf(4), { perGroup: -1 })).toThrow(RangeError);
    expect(() => qualifiers(groupsOf(4), { total: 1.5 })).toThrow(RangeError);
  });

  it('RUL-009 AC3: names the qualifiers in seed order, winners before runners-up, seeds numbered from 1', () => {
    const { qualifiers: q } = qualifiers(groupsOf(4, 4, 4), { perGroup: 2 });
    expect(q.map((x) => x.seed)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(q.map((x) => x.position)).toEqual([1, 1, 1, 2, 2, 2]);
    expect(q[0]).toEqual({ seed: 1, playerId: 'g1p1', groupId: 'G1', position: 1 });
  });

  it('RUL-009 AC3: the order is deterministic for the same input', () => {
    const g = groupsOf(4, 3, 4);
    expect(qualifiers(g, { total: 7 })).toEqual(qualifiers(g, { total: 7 }));
  });
});
