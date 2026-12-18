// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { liveKeys } from '@/lib/live';
import { GroupsTab } from '../GroupsTab';
import { fixture, okJson, renderTab } from './tab-helpers';
import '@/lib/i18n';

const standingsGet = vi.fn();
const tablesGet = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        standings: { $get: (...args: unknown[]) => standingsGet(...args) },
        tables: { $get: (...args: unknown[]) => tablesGet(...args) },
      },
    },
  },
}));

function row(position: number, playerId: string, name: string, over: Record<string, unknown> = {}) {
  return {
    position,
    tied: false,
    playerId,
    name,
    played: 2,
    won: 3 - position,
    lost: position - 1,
    points: 5 - position,
    setsFor: 4 - position,
    setsAgainst: position,
    pointsFor: 60,
    pointsAgainst: 50,
    ...over,
  };
}

function standings(fixtures: unknown[] = [fixture()], extraRow: Record<string, unknown> = {}) {
  return okJson({
    divisions: [
      {
        id: 'd1',
        name: 'Ženy',
        stage: 'group_stage',
        groups: [
          {
            id: 'g1',
            name: 'Skupina A',
            standings: [
              row(1, 'p1', 'Mária Kováčová', extraRow),
              row(2, 'p2', 'Lucia Szabová'),
              row(3, 'p3', 'Zuzana Balážová'),
            ],
            fixtures,
          },
        ],
      },
      {
        id: 'd2',
        name: 'Muži 18–35',
        stage: 'group_stage',
        groups: [{ id: 'g2', name: 'Skupina A', standings: [row(1, 'p4', 'Peter Novák')], fixtures: [] }],
      },
    ],
  });
}

beforeEach(() => {
  standingsGet.mockReset().mockResolvedValue(standings());
  tablesGet.mockReset().mockResolvedValue(okJson({ tables: [{ id: 't1' }] }));
});

afterEach(() => {
  cleanup();
});

describe('DSH-004 AC1: standings and fixtures for each group of each division', () => {
  it('DSH-004 AC1: one card per group of every division, with the division and the group name', async () => {
    renderTab(<GroupsTab />);
    const cards = await screen.findAllByRole('article');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByText('Ženy')).toBeTruthy();
    expect(within(cards[0]!).getByRole('heading', { name: 'Skupina A' })).toBeTruthy();
    expect(within(cards[1]!).getByText('Muži 18–35')).toBeTruthy();
    expect(within(cards[1]!).getByText('Peter Novák')).toBeTruthy();
  });

  it('DSH-004 AC1: the standings keep the server order (RUL-008) with position, wins, sets and points (RUL-007)', async () => {
    renderTab(<GroupsTab />);
    const table = await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    const rows = within(table).getAllByRole('row');
    expect(rows.map((r) => r.textContent)).toEqual([
      'HRÁČVÝHRYSETYBODY',
      '1Mária Kováčová23–14',
      '2Lucia Szabová12–23',
      '3Zuzana Balážová01–32',
    ]);
  });

  it('DSH-004 AC1: tied players show the shared position the server gives them', async () => {
    standingsGet.mockResolvedValue(standings([fixture()], { position: 1, tied: true }));
    renderTab(<GroupsTab />);
    const table = await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    expect(within(table).getAllByRole('row')[1]!.textContent).toBe('1Mária Kováčová23–14');
  });

  it('DSH-004 AC1: the fixtures of a group are listed with their results, and the progress counts played matches', async () => {
    standingsGet.mockResolvedValue(
      standings([
        fixture({ id: 'f1', status: 'completed', sets: [{ pointsA: 11, pointsB: 4 }, { pointsA: 11, pointsB: 6 }], winnerId: 'p1' }),
        fixture({ id: 'f2', status: 'scheduled', playerA: { id: 'p2', name: 'Lucia Szabová' }, playerB: { id: 'p3', name: 'Zuzana Balážová' } }),
        fixture({ id: 'f3', status: 'cancelled' }),
      ]),
    );
    const { container } = renderTab(<GroupsTab />);
    await screen.findByText('ZÁPASY SKUPINY', { selector: '[data-group-id="g1"] .eyebrow' });
    const card = container.querySelector('[data-group-id="g1"]') as HTMLElement;
    expect(card.querySelectorAll('.match-row')).toHaveLength(3);
    expect(within(card).getByText('KONEČNÝ VÝSLEDOK')).toBeTruthy();
    expect(within(card).getByText('1 / 2 zápasov')).toBeTruthy();
    const empty = container.querySelector('[data-group-id="g2"]') as HTMLElement;
    expect(within(empty).getByText('Zápasy skupiny ešte nie sú určené.')).toBeTruthy();
  });

  it('DSH-004 AC1: no locked group yet shows the empty state (DSH-004 Default)', async () => {
    standingsGet.mockResolvedValue(okJson({ divisions: [{ id: 'd1', name: 'Ženy', stage: 'started', groups: [] }] }));
    renderTab(<GroupsTab />);
    expect(await screen.findByText('Žiadne skupiny')).toBeTruthy();
    expect(screen.getByText('Skupiny sa zobrazia, keď ich organizátori uzamknú.')).toBeTruthy();
  });

  it('DSH-004 AC1: while the standings load it says so', () => {
    standingsGet.mockReturnValue(new Promise(() => undefined));
    renderTab(<GroupsTab />);
    expect(screen.getByRole('status').textContent).toBe('Načítavame skupiny…');
  });

  it('DSH-004 AC1: a failed load is an error with a retry, never an empty list', async () => {
    standingsGet.mockRejectedValueOnce(new Error('down'));
    renderTab(<GroupsTab />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Skupiny sa nepodarilo načítať.');
    expect(screen.queryByText('Žiadne skupiny')).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' })).toBeTruthy();
  });
});

describe('DSH-001 AC2: the Groups tab updates live', () => {
  it('DSH-001 AC2: a standings refresh (the live key) reads the standings again and shows the new order', async () => {
    const { queryClient } = renderTab(<GroupsTab />);
    await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    standingsGet.mockResolvedValue(
      okJson({
        divisions: [
          {
            id: 'd1',
            name: 'Ženy',
            stage: 'group_stage',
            groups: [{ id: 'g1', name: 'Skupina A', standings: [row(1, 'p2', 'Lucia Szabová'), row(2, 'p1', 'Mária Kováčová')], fixtures: [] }],
          },
        ],
      }),
    );
    // what refreshTargets does for a `standings` event (lib/live/keys.ts)
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: liveKeys.standings() });
    });
    const table = await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    await waitFor(() => expect(within(table).getAllByRole('row')[1]!.textContent).toContain('Lucia Szabová'));
  });

  it('DSH-001 AC2: a score tap moves the points of a fixture in play', async () => {
    standingsGet.mockResolvedValue(standings([fixture({ id: 'f1', status: 'in_play' })]));
    const { queryClient, live } = renderTab(<GroupsTab />);
    await screen.findByText('PRÁVE SA HRÁ');
    await waitFor(() => expect(live.watched.at(-1)).toEqual(['t1']));
    act(() =>
      queryClient.setQueryData(liveKeys.table('t1'), {
        seq: 3,
        score: { match: 'f1', sets: [0, 0], points: [7, 5], server: 'B', setIndex: 0, timeoutEndsAt: null },
      }),
    );
    await waitFor(() => expect(document.querySelector('[data-match-id="f1"] .current-game')?.textContent).toBe('7'));
  });
});

describe('DSH-001 AC3 / PRV-001: the Groups tab shows names and never age or sex', () => {
  it('DSH-001 AC3: fields the public standings must not carry never reach the screen', async () => {
    standingsGet.mockResolvedValue(standings([fixture()], { age: 15, sex: 'F', birthYear: 2011, email: 'x@example.test' }));
    const { container } = renderTab(<GroupsTab />);
    await screen.findAllByText('Mária Kováčová');
    const cards = [...container.querySelectorAll('.group-card')].map((c) => c.textContent).join(' ');
    expect(cards).not.toMatch(/15|2011|example\.test|vek\b|pohlavie|rokov/i);
    // no element holds a bare sex value
    const leaves = [...container.querySelectorAll('.group-card *')].filter((el) => el.children.length === 0);
    expect(leaves.map((el) => el.textContent?.trim())).not.toContain('F');
  });
});
