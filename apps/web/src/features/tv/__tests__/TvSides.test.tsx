// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { TvTableCard } from '../TvTableCard';
import type { PublicTable } from '../tv-api';
import type { LiveScore } from '@/lib/live';
import '@/lib/i18n';
/** DSH-007 item 2 (#1250): the sets won, read from each player's row, as "a : b". */
const setsOf = (root: ParentNode) => Array.from(root.querySelectorAll('.tv-row-sets')).map((s) => s.textContent).join(' : ');


/** A synthetic table in play (names from docs/05-slovak.md): A has 1 set and 7 points, B 0 and 5. */
function table(over: Partial<NonNullable<PublicTable['current']>> = {}): PublicTable {
  return {
    id: 't1', label: '1', status: 'in_play', seq: 4,
    current: {
      matchId: 'm1', status: 'in_play', playerA: 'Mária Kováčová', playerB: 'Lucia Szabová', bestOf: 5,
      sets: [1, 0], points: [7, 5], setIndex: 1, server: 'A', timeoutEndsAt: null, refereeName: null,
      games: [{ index: 1, pointsA: 11, pointsB: 8, startedAt: null, endedAt: '2026-12-29T09:10:00.000Z' }],
      setStartedAt: null, matchStartedAt: null, startLeft: 'A',
      ...over,
    },
    queue: [],
  } as PublicTable;
}

/** The card's rows top to bottom as [name, points]. */
const rows = () => Array.from(document.querySelectorAll('.tv-player-row')).map((r) => [
  r.querySelector('.tv-player-name')?.textContent, r.querySelector('.tv-row-points')?.textContent,
]);

afterEach(() => cleanup());

describe('SCO-015 AC6: the TV card shows the players on the sides of the set in play', () => {
  it('SCO-015 AC6: the referee\'s left player comes first, with their own points; the sets follow the same order', () => {
    // Started with A on the left; set 2 (index 1) is played with the ends changed, so B is on the left.
    render(<TvTableCard table={table({ startLeft: 'A', setIndex: 1 })} live={undefined} />);
    expect(rows()).toEqual([['Lucia Szabová', '5'], ['Mária Kováčová', '7']]);
    expect(setsOf(document)).toMatch(/0\D+1/);
  });

  it('SCO-015 AC6: in the first set the sides are as the referee set them at the start', () => {
    render(<TvTableCard table={table({ startLeft: 'B', setIndex: 0, sets: [0, 0], points: [2, 3], games: [] })} live={undefined} />);
    expect(rows()).toEqual([['Lucia Szabová', '3'], ['Mária Kováčová', '2']]);
  });

  it('SCO-015 AC6: a live score in a later set moves the players to their new ends', () => {
    const next: LiveScore = { match: 'm1', sets: [1, 0], points: [0, 0], server: 'B', setIndex: 1, timeoutEndsAt: null };
    render(<TvTableCard table={table({ startLeft: 'B', setIndex: 0, sets: [0, 0], points: [10, 3], games: [] })}
      live={next} />);
    expect(rows().map((r) => r[0])).toEqual(['Mária Kováčová', 'Lucia Szabová']);
  });

  it('SCO-015 AC6: in the deciding set the rows change ends once a player reaches 5 points', () => {
    // Best of 5, set 5 (index 4) is the deciding set; started with A on the left, so A is first at 4:4.
    const deciding = { startLeft: 'A' as const, setIndex: 4, sets: [2, 2], games: [] };
    render(<TvTableCard table={table({ ...deciding, points: [4, 4] })} live={undefined} />);
    expect(rows().map((r) => r[0])).toEqual(['Mária Kováčová', 'Lucia Szabová']);
    cleanup();
    render(<TvTableCard table={table({ ...deciding, points: [5, 4] })} live={undefined} />);
    expect(rows()).toEqual([['Lucia Szabová', '4'], ['Mária Kováčová', '5']]);
  });

  it('SCO-015 AC7: a match with no side saved keeps player A first in every set', () => {
    render(<TvTableCard table={table({ startLeft: null, setIndex: 1 })} live={undefined} />);
    expect(rows()).toEqual([['Mária Kováčová', '7'], ['Lucia Szabová', '5']]);
  });

  it('SCO-015 AC6: DSH-007 AC2 (#1308): set columns, the winner accent and the serve dot follow their player when the ends change', () => {
    for (const startLeft of ['A', 'B'] as const) {
      render(<TvTableCard table={table({ startLeft, server: 'B' })} live={undefined} />);
      const byName = Object.fromEntries(
        Array.from(document.querySelectorAll('.tv-player-row')).map((r) => [
          r.querySelector('.tv-player-name')?.textContent,
          {
            cells: Array.from(r.querySelectorAll('.tv-row-set')).map((c) => c.textContent),
            won: Array.from(r.querySelectorAll('.tv-row-set-won')).map((c) => c.getAttribute('data-set-index')),
            serving: r.querySelector('.tv-serve-dot') !== null,
          },
        ]),
      );
      expect(byName['Mária Kováčová']).toEqual({ cells: ['11', '7'], won: ['1'], serving: false });
      expect(byName['Lucia Szabová']).toEqual({ cells: ['8', '5'], won: [], serving: true });
      cleanup();
    }
  });
});
