import { describe, expect, it } from 'vitest';
import { drawTie } from './tieDraw';
import type { OpenTie } from './tieDecider';

// Synthetic Slovak sample names (docs/05-slovak.md) as player ids.
const p = (playerId: string, groupId: string) => ({ playerId, groupId });
const players = [p('jana', 'A'), p('peter', 'B'), p('martina', 'C'), p('juraj', 'D'), p('lucia', 'E')];
const okOf = <T extends { ok: boolean }>(r: T) => {
  if (!r.ok) throw new Error('unexpected refusal');
  return r as Extract<T, { ok: true }>;
};

describe('random draw (RUL-010 item 3)', () => {
  it('RUL-010 AC3: the same seed and the same players give the same result', () => {
    const tie: OpenTie = { players, spots: 2 };
    expect(drawTie(tie, 2026)).toEqual(drawTie(tie, 2026));
  });

  it('RUL-010 AC3: the same seed gives the same result whatever the order the players are passed in', () => {
    const base = okOf(drawTie({ players, spots: 2 }, 12345));
    const orders = [[...players].reverse(), [players[2], players[0], players[4], players[1], players[3]], [players[4], players[3], players[2], players[1], players[0]]];
    for (const order of orders) {
      const r = okOf(drawTie({ players: order, spots: 2 }, 12345));
      expect(r).toEqual(base);
    }
  });

  it('RUL-010 AC3: different seeds can choose differently', () => {
    const chosen = new Set(Array.from({ length: 40 }, (_, seed) => okOf(drawTie({ players, spots: 1 }, seed)).draw.chosen[0]));
    expect(chosen.size).toBeGreaterThan(1);
  });

  it('RUL-010 AC3: the result carries the seed and the chosen ids, and is the common settlement shape', () => {
    const r = okOf(drawTie({ players, spots: 2 }, 7));
    expect(r.draw.seed).toBe(7);
    expect(r.draw.chosen).toEqual(r.settled.flat().map((x) => x.playerId));
    expect(r.status).toBe('settled'); // a draw gives a full order: each drawn player is a rank of one
    expect(r.settled).toHaveLength(2);
    expect(r.eliminated).toHaveLength(3);
    expect(r.stillTied).toBeNull();
    expect([...r.settled, ...r.eliminated].flat().map((x) => x.playerId).sort()).toEqual(['jana', 'juraj', 'lucia', 'martina', 'peter']);
  });

  it('RUL-010 AC3: works for none, one or all spots; more spots than players is refused', () => {
    expect(okOf(drawTie({ players, spots: 0 }, 1)).settled).toEqual([]);
    expect(okOf(drawTie({ players: [p('jana', 'A')], spots: 1 }, 1)).settled).toEqual([[p('jana', 'A')]]);
    expect(okOf(drawTie({ players, spots: 5 }, 1)).eliminated).toEqual([]);
    expect(drawTie({ players, spots: 9 }, 1)).toEqual({ ok: false, reason: 'invalid_spots' });
  });

  it('RUL-010 AC3: a tie whose spots cover everyone is ordered by one recorded draw, without extra matches', () => {
    // Everyone qualifies and only the order between players of different groups is open (the seeds).
    const all: OpenTie = { players, spots: players.length };
    const r = okOf(drawTie(all, 99));
    expect(r.status).toBe('settled');
    expect(r.eliminated).toEqual([]);
    expect(r.settled.every((rank) => rank.length === 1)).toBe(true);
    expect(r.draw).toEqual({ seed: 99, chosen: r.settled.flat().map((x) => x.playerId) });
    expect(r.draw.chosen).toHaveLength(5);
    // The same seed gives the same order, whatever order the players are passed in.
    expect(okOf(drawTie({ players: [...players].reverse(), spots: players.length }, 99)).draw).toEqual(r.draw);
  });

  it('RUL-010 AC3: refuses a seed that is not an integer and a spots count that is negative or fractional', () => {
    expect(drawTie({ players, spots: 1 }, 1.5)).toEqual({ ok: false, reason: 'invalid_seed' });
    expect(drawTie({ players, spots: -1 }, 1)).toEqual({ ok: false, reason: 'invalid_spots' });
    expect(drawTie({ players, spots: 1.5 }, 1)).toEqual({ ok: false, reason: 'invalid_spots' });
    expect(drawTie({ players: [], spots: 1 }, 1)).toEqual({ ok: false, reason: 'empty_tie' });
    expect(drawTie({ players: [p('jana', 'A'), p('jana', 'A')], spots: 1 }, 1)).toEqual({ ok: false, reason: 'duplicate_player' });
  });

  it('RUL-010 AC3: the seed is a whole number from 0 to 2^32 - 1; anything else is refused', () => {
    expect(okOf(drawTie({ players, spots: 1 }, 0)).draw.seed).toBe(0);
    expect(okOf(drawTie({ players, spots: 1 }, 2 ** 32 - 1)).draw.seed).toBe(2 ** 32 - 1);
    expect(drawTie({ players, spots: 1 }, 2 ** 32)).toEqual({ ok: false, reason: 'invalid_seed' });
    expect(drawTie({ players, spots: 1 }, -1)).toEqual({ ok: false, reason: 'invalid_seed' });
    expect(drawTie({ players, spots: 1 }, Number.NaN)).toEqual({ ok: false, reason: 'invalid_seed' });
  });

  it('RUL-010 AC3: over many seeds each of the players is chosen sometimes (the draw is not fixed by order)', () => {
    const counts = new Map<string, number>();
    for (let seed = 0; seed < 500; seed++) {
      const id = okOf(drawTie({ players, spots: 1 }, seed)).draw.chosen[0];
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    expect(counts.size).toBe(5);
    for (const n of counts.values()) expect(n).toBeGreaterThan(50);
  });
});
