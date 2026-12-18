// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { TvTableCard } from '../TvTableCard';
import { TvScreen } from '../TvScreen';
import type { PublicTable } from '../tv-api';
import { okJson, renderTab } from '../../dashboard/__tests__/tab-helpers';
import '@/lib/i18n';

const tablesGet = vi.fn();
const standingsGet = vi.fn();
const tournamentGet = vi.fn();

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ to, className, children }: { to: string; className?: string; children?: ReactNode }) => (
    <a href={to} className={className}>{children}</a>
  ),
}));

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        tables: { $get: (...args: unknown[]) => tablesGet(...args) },
        standings: { $get: (...args: unknown[]) => standingsGet(...args) },
        tournament: { $get: (...args: unknown[]) => tournamentGet(...args) },
      },
    },
  },
}));

const NONE = { A: { yellow: false, red: false }, B: { yellow: false, red: false } };

/** A synthetic table in play (names from docs/05-slovak.md): A has a yellow card, B has used their timeout. */
function table(over: Partial<NonNullable<PublicTable['current']>> = {}): PublicTable {
  return {
    id: 't1', label: '1', status: 'in_play', seq: 4,
    current: {
      matchId: 'm1', status: 'in_play', playerA: 'Mária Kováčová', playerB: 'Lucia Szabová', bestOf: 5,
      sets: [0, 0], points: [3, 2], setIndex: 0, server: 'A', timeoutEndsAt: null, refereeName: null,
      games: [], setStartedAt: null, matchStartedAt: null, startLeft: 'A',
      cards: { ...NONE, A: { yellow: true, red: false } },
      timeoutUsed: { A: false, B: true },
      ...over,
    },
    queue: [],
  } as PublicTable;
}

/** Each row's player name and the names of the marks beside it, top to bottom. */
const marks = () =>
  Array.from(document.querySelectorAll('.tv-player-row')).map((row) => [
    row.querySelector('.tv-player-name')?.firstChild?.textContent,
    Array.from(row.querySelectorAll('[role="img"]')).map((m) => m.getAttribute('aria-label')),
  ]);

beforeEach(() => {
  tablesGet.mockReset().mockResolvedValue(okJson({ tables: [table()] }));
  standingsGet.mockReset().mockResolvedValue(okJson({ divisions: [] }));
  tournamentGet.mockReset();
});

afterEach(() => cleanup());

describe('DSH-007 AC2: the cards and the used timeout on each player\'s row of the TV card', () => {
  it('DSH-007 AC2 & SCO-016 AC7: each card given shows on its player\'s row; a row with no mark shows none', () => {
    render(<TvTableCard table={table({ timeoutUsed: { A: false, B: false } })} live={undefined} />);
    expect(marks()).toEqual([['Mária Kováčová', ['Žltá karta']], ['Lucia Szabová', []]]);
  });

  it('SCO-009 AC6: a used timeout shows its icon on that player\'s row while the setting is on', () => {
    render(<TvTableCard table={table()} live={undefined} />);
    expect(marks()).toEqual([['Mária Kováčová', ['Žltá karta']], ['Lucia Szabová', ['Oddychový čas využitý']]]);
  });

  it('DSH-007 AC2: the marks follow their player when the ends change', () => {
    // Set 2 (index 1) with A started on the left: B is now on the left, first.
    render(<TvTableCard table={table({ setIndex: 1, sets: [1, 0], points: [0, 0] })} live={undefined} />);
    expect(marks()).toEqual([['Lucia Szabová', ['Oddychový čas využitý']], ['Mária Kováčová', ['Žltá karta']]]);
  });

  it('SCO-016 AC7: a red card shows in red on that player\'s row', () => {
    render(<TvTableCard table={table({ cards: { ...NONE, B: { yellow: true, red: true } }, timeoutUsed: { A: false, B: false } })} live={undefined} />);
    expect(marks()[1]).toEqual(['Lucia Szabová', ['Žltá karta', 'Červená karta']]);
  });

  it('DSH-007 AC2: a read without the fields (an older server) shows no marks', () => {
    render(<TvTableCard table={table({ cards: undefined, timeoutUsed: undefined })} live={undefined} />);
    expect(marks()).toEqual([['Mária Kováčová', []], ['Lucia Szabová', []]]);
  });
});

describe('ADM-002 AC1: the TV follows the tournament\'s timeout-icon setting', () => {
  it('ADM-002 AC1: with the setting off, the TV hides the used-timeout icon and keeps the cards', async () => {
    tournamentGet.mockResolvedValue(okJson({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', tvTimeoutIcon: false }));
    renderTab(<TvScreen />);
    const el = (await screen.findAllByRole('article'))[0];
    await waitFor(() => expect(tournamentGet).toHaveBeenCalled());
    await waitFor(() => expect(within(el).queryByRole('img', { name: 'Oddychový čas využitý' })).toBeNull());
    expect(within(el).getByRole('img', { name: 'Žltá karta' })).toBeTruthy();
  });

  it('ADM-002 AC1: with the setting on, the TV shows the used-timeout icon', async () => {
    tournamentGet.mockResolvedValue(okJson({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', tvTimeoutIcon: true }));
    renderTab(<TvScreen />);
    const el = (await screen.findAllByRole('article'))[0];
    expect(await within(el).findByRole('img', { name: 'Oddychový čas využitý' })).toBeTruthy();
  });
});
