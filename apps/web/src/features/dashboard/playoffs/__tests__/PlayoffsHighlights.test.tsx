// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { liveKeys } from '@/lib/live';
import { PlayoffsTab } from '../PlayoffsTab';
import { fixture, okJson, renderTab } from '../../__tests__/tab-helpers';
import '@/lib/i18n';

const bracketGet = vi.fn();
const tablesGet = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        bracket: { $get: (...args: unknown[]) => bracketGet(...args) },
        tables: { $get: (...args: unknown[]) => tablesGet(...args) },
      },
    },
  },
}));

const P = {
  p1: { id: 'p1', name: 'Mária Kováčová' },
  p2: { id: 'p2', name: 'Peter Novák' },
  p3: { id: 'p3', name: 'Lucia Szabová' },
  p4: { id: 'p4', name: 'Zuzana Balážová' },
  p5: { id: 'p5', name: 'Martin Tóth' },
};

type Over = Record<string, unknown>;

function bm(id: string, round: number, over: Over = {}) {
  return {
    ...fixture({ id, stage: 'playoff', round, playerA: null, playerB: null }),
    nextMatchId: null,
    nextSlot: null,
    loserNextMatchId: null,
    loserNextSlot: null,
    ...over,
  };
}

const done = (winner: string, a: number, b: number) => ({ status: 'completed', setsWonA: a, setsWonB: b, winnerId: winner, tableLabel: null });

/**
 * Five qualifiers in byes mode (RUL-011): Zuzana Balážová wins round 1 and meets Mária Kováčová (on a bye) in semi-final
 * s1; Peter Novák and Lucia Szabová (both on byes) play s2; then the final f and the third-place match t.
 */
function bracket(over: { s1?: Over; s2?: Over; f?: Over; t?: Over } = {}) {
  return okJson({
    divisions: [
      {
        id: 'd1',
        name: 'Ženy',
        stage: 'playoffs',
        rounds: [
          {
            round: 1,
            matches: [
              bm('r1', 1, { playerA: P.p4, playerB: P.p5, ...done('p4', 2, 0), nextMatchId: 's1', nextSlot: 'B' }),
            ],
          },
          {
            round: 2,
            matches: [
              bm('s1', 2, { playerA: P.p1, playerB: P.p4, nextMatchId: 'f', nextSlot: 'A', loserNextMatchId: 't', loserNextSlot: 'A', ...over.s1 }),
              bm('s2', 2, { playerA: P.p2, playerB: P.p3, nextMatchId: 'f', nextSlot: 'B', loserNextMatchId: 't', loserNextSlot: 'B', ...over.s2 }),
            ],
          },
          { round: 3, matches: [bm('f', 3, over.f)] },
        ],
        thirdPlace: bm('t', 3, over.t),
      },
    ],
  });
}

const card = (container: HTMLElement, id: string) => container.querySelector(`[data-match-id="${id}"]`) as HTMLElement;
const pathCards = (container: HTMLElement) =>
  [...container.querySelectorAll('.bracket-match-path')].map((c) => c.getAttribute('data-match-id')).sort();
const pathLines = (container: HTMLElement) =>
  [...container.querySelectorAll('.bracket-lines path.bracket-path')].map((p) => `${p.getAttribute('data-from')}>${p.getAttribute('data-to')}`).sort();
const marked = (container: HTMLElement) =>
  [...container.querySelectorAll('.bracket-finalist')].map(
    (row) => `${row.closest('[data-match-id]')!.getAttribute('data-match-id')}:${row.getAttribute('data-slot')}`,
  ).sort();

beforeEach(() => {
  bracketGet.mockReset().mockResolvedValue(bracket());
  tablesGet.mockReset().mockResolvedValue(okJson({ tables: [{ id: 't1' }] }));
});

afterEach(() => {
  cleanup();
});

describe('DSH-005 AC2: the match in play is highlighted', () => {
  it('DSH-005 AC2: a match in play is highlighted with a NAŽIVO label; one not yet started is not', async () => {
    bracketGet.mockResolvedValue(bracket({ s1: { status: 'in_play', tableLabel: '3' } }));
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    const s1 = card(container, 's1');
    expect(s1.classList.contains('bracket-match-live')).toBe(true);
    expect(s1.getAttribute('data-live')).toBe('true');
    expect(within(s1).getByText('NAŽIVO')).toBeTruthy();
    expect(s1.querySelector('.bracket-live-label .live-pulse')).toBeTruthy();
    const s2 = card(container, 's2');
    expect(s2.classList.contains('bracket-match-live')).toBe(false);
    expect(within(s2).queryByText('NAŽIVO')).toBeNull();
    expect(container.querySelectorAll('.bracket-match-live')).toHaveLength(1);
  });

  it('DSH-005 AC2: a live update highlights the match that starts and un-highlights the one that ends', async () => {
    bracketGet.mockResolvedValue(bracket({ s1: { status: 'in_play', tableLabel: '3' } }));
    const { queryClient, container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    expect(card(container, 's1').classList.contains('bracket-match-live')).toBe(true);

    bracketGet.mockResolvedValue(bracket({ s1: done('p1', 3, 1), s2: { status: 'in_play', tableLabel: '2' }, f: { playerA: P.p1 } }));
    // what refreshTargets does for a `bracket` event (lib/live/keys.ts)
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: liveKeys.bracket() });
    });
    await waitFor(() => expect(card(container, 's1').getAttribute('data-status')).toBe('completed'));
    expect(card(container, 's1').classList.contains('bracket-match-live')).toBe(false);
    expect(within(card(container, 's1')).queryByText('NAŽIVO')).toBeNull();
    expect(card(container, 's2').classList.contains('bracket-match-live')).toBe(true);
    expect(within(card(container, 's2')).getByText('NAŽIVO')).toBeTruthy();
  });

  it('DSH-005 AC2: the third-place match is highlighted while it is in play, and is never on a finalist path', async () => {
    bracketGet.mockResolvedValue(
      bracket({
        s1: done('p1', 3, 1),
        s2: done('p2', 3, 0),
        f: { playerA: P.p1, playerB: P.p2 },
        t: { playerA: P.p4, playerB: P.p3, status: 'in_play', tableLabel: '1' },
      }),
    );
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    const third = card(container, 't');
    expect(third.classList.contains('bracket-match-live')).toBe(true);
    expect(within(third).getByText('NAŽIVO')).toBeTruthy();
    expect(third.classList.contains('bracket-match-path')).toBe(false);
    expect(third.querySelector('.bracket-finalist')).toBeNull();
  });
});

describe("DSH-005 AC2: each finalist's path to the final is highlighted", () => {
  it('DSH-005 AC2: before the semi-finals are decided, no path is highlighted', async () => {
    bracketGet.mockResolvedValue(bracket({ s1: { status: 'in_play', tableLabel: '3' } }));
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    expect(pathCards(container)).toEqual([]);
    expect(pathLines(container)).toEqual([]);
    expect(marked(container)).toEqual([]);
  });

  it('DSH-005 AC2: after one semi-final, that finalist path is highlighted back to the first round', async () => {
    bracketGet.mockResolvedValue(bracket({ s1: done('p4', 1, 3), f: { playerA: P.p4 } }));
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    expect(pathCards(container)).toEqual(['f', 'r1', 's1']);
    expect(pathLines(container)).toEqual(['r1>s1', 's1>f']);
    expect(marked(container)).toEqual(['f:A', 'r1:A', 's1:B']);
  });

  it('DSH-005 AC2: after both semi-finals both paths are highlighted, and a path stops at a bye', async () => {
    bracketGet.mockResolvedValue(bracket({ s1: done('p4', 1, 3), s2: done('p2', 3, 2), f: { playerA: P.p4, playerB: P.p2 } }));
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    expect(pathCards(container)).toEqual(['f', 'r1', 's1', 's2']);
    expect(pathLines(container)).toEqual(['r1>s1', 's1>f', 's2>f']);
    expect(marked(container)).toEqual(['f:A', 'f:B', 'r1:A', 's1:B', 's2:A']);
    // Peter Novák came to s2 on a bye: the bye is still marked and nothing before s2 is on the path
    expect(card(container, 's2').querySelector('[data-slot="A"] .bracket-bye')?.textContent).toBe('VOĽNÝ ŽREB');
  });

  it('DSH-005 AC2: a path appears on the live update that puts a finalist in the final', async () => {
    const { queryClient, container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    expect(pathCards(container)).toEqual([]);
    bracketGet.mockResolvedValue(bracket({ s2: done('p3', 0, 3), f: { playerB: P.p3 } }));
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: liveKeys.bracket() });
    });
    await waitFor(() => expect(pathCards(container)).toEqual(['f', 's2']));
    expect(marked(container)).toEqual(['f:B', 's2:B']);
  });
});

describe('DSH-005 AC2: the highlights never rely on colour alone', () => {
  it('DSH-005 AC2: the live match says NAŽIVO in text and each finalist row carries a labelled trophy marker', async () => {
    bracketGet.mockResolvedValue(
      bracket({ s1: done('p4', 1, 3), s2: { status: 'in_play', tableLabel: '2' }, f: { playerA: P.p4 } }),
    );
    const { container } = renderTab(<PlayoffsTab />);
    await screen.findAllByRole('region');
    expect(within(card(container, 's2')).getByText('NAŽIVO')).toBeTruthy();
    const rows = [...container.querySelectorAll('.bracket-finalist')];
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const mark = row.querySelector('.bracket-path-mark') as HTMLElement;
      expect(mark.querySelector('svg')).toBeTruthy();
      expect(mark.getAttribute('title')).toBe('Cesta do finále');
      expect(within(mark).getByText('Cesta do finále').className).toBe('sr-only');
      expect(row.textContent).toContain('Zuzana Balážová');
    }
    // nobody else gets the marker
    expect(container.querySelectorAll('.bracket-path-mark')).toHaveLength(3);
  });
});
