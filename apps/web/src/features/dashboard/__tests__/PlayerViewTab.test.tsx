// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { liveKeys } from '@/lib/live';
import { RpcError } from '@/lib/rpc';
import { PERSONAL_LINK_STORAGE_KEY, storePersonalLink } from '@/lib/personal-link';
import { PlayerViewTab } from '../PlayerViewTab';
import { fakeLiveClient, okJson, renderTab } from './tab-helpers';
import '@/lib/i18n';

const playerGet = vi.fn();

vi.mock('@/lib/api', () => ({
  api: { api: { player: { $get: (...args: unknown[]) => playerGet(...args) } } },
}));

const TOKEN = 'tok_synthetic_0123456789';

function renderInRouter(live = fakeLiveClient()) {
  // #1030: the page's tournament is read from the address, as in the browser.
  window.history.replaceState(null, '', '/t/t1/player-view');
  const root = createRootRoute({ component: () => <Outlet /> });
  const tab = createRoute({ getParentRoute: () => root, path: '/t/$tournamentId/player-view', component: PlayerViewTab });
  const player = createRoute({ getParentRoute: () => root, path: '/t/$tournamentId/player', component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([tab, player]),
    history: createMemoryHistory({ initialEntries: ['/t/t1/player-view'] }),
  });
  return renderTab(<RouterProvider router={router as never} />, live);
}

function playerMatch(over: Record<string, unknown> = {}) {
  return {
    id: 'm1',
    stage: 'group',
    round: 1,
    status: 'scheduled',
    called: false,
    opponent: { id: 'p2', name: 'Peter Novák' },
    tableLabel: null,
    tableId: null,
    sets: [],
    setsWon: null,
    setsLost: null,
    winner: null,
    ...over,
  };
}

function pageData(over: Record<string, unknown> = {}) {
  const next = playerMatch({ id: 'm2', status: 'scheduled', tableLabel: '4', tableId: 't4', opponent: { id: 'p3', name: 'Lucia Szabová' } });
  return {
    player: { id: 'p-self', name: 'Mária Kováčová', withdrawn: false },
    division: { id: 'd1', name: 'Ženy', stage: 'group_stage' },
    group: {
      id: 'g1',
      name: 'Skupina A',
      position: 2,
      tied: false,
      standings: [
        { position: 1, tied: false, playerId: 'p2', name: 'Peter Novák', played: 1, won: 1, lost: 0, points: 2, setsFor: 2, setsAgainst: 1, pointsFor: 30, pointsAgainst: 28 },
        { position: 2, tied: false, playerId: 'p1', name: 'Mária Kováčová', played: 1, won: 0, lost: 1, points: 1, setsFor: 1, setsAgainst: 2, pointsFor: 28, pointsAgainst: 30 },
      ],
    },
    matches: [
      playerMatch({
        status: 'completed',
        sets: [{ mine: 11, theirs: 9 }, { mine: 7, theirs: 11 }, { mine: 8, theirs: 11 }],
        setsWon: 1,
        setsLost: 2,
        winner: 'opponent',
      }),
      next,
    ],
    nextMatch: next,
    called: null,
    ...over,
  };
}

beforeEach(() => {
  localStorage.clear();
  playerGet.mockReset().mockResolvedValue(okJson(pageData()));
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
  cleanup();
});

describe('DSH-001 AC1: the Player view tab', () => {
  it('DSH-001 AC1: with no personal link kept on this phone, the tab says a link is needed and asks nothing', async () => {
    renderInRouter();
    expect(await screen.findByRole('heading', { name: 'Potrebuješ osobný odkaz' })).toBeTruthy();
    expect(playerGet).not.toHaveBeenCalled();
  });
});

describe('DSH-006 AC1: from the personal link the player sees group position, matches with results, next match and table', () => {
  it('DSH-006 AC1: the stored link is read with GET /api/player and shows position, next match with table, and results', async () => {
    storePersonalLink(TOKEN);
    renderInRouter();
    expect(await screen.findByRole('heading', { name: 'Mária Kováčová' })).toBeTruthy();
    expect(playerGet).toHaveBeenCalledWith({ query: { token: TOKEN } }, expect.anything());
    expect(screen.getByText('Ženy')).toBeTruthy();
    expect(screen.getByText('Tvoje poradie: 2. miesto')).toBeTruthy();
    expect(screen.getByText('proti Lucia Szabová · Stôl 4')).toBeTruthy();
    const m1 = document.querySelector('[data-match-id="m1"]') as HTMLElement;
    expect(m1.textContent).toContain('proti Peter Novák');
    expect(m1.textContent).toContain('Prehra 1:2 · Sety 11:9, 7:11, 8:11');
    const link = screen.getByRole('link', { name: 'Otvoriť kartu hráča' });
    expect(link.getAttribute('href')).toBe(`/t/t1/player?token=${TOKEN}`);
  });

  it('BUF-008 AC5: the public dashboard\'s player view never shows the buffet QR card', async () => {
    storePersonalLink(TOKEN);
    renderInRouter();
    expect(await screen.findByRole('heading', { name: 'Mária Kováčová' })).toBeTruthy();
    expect(screen.queryByText('Tvoj QR kód')).toBeNull();
    expect(document.querySelector('[data-testid="player-qr"]')).toBeNull();
  });

  it('DSH-006 AC1: a tied place and a group not shown yet are said as such', async () => {
    storePersonalLink(TOKEN);
    playerGet.mockResolvedValue(okJson(pageData({ group: { ...pageData().group, tied: true } })));
    renderInRouter();
    expect(await screen.findByText('Delíš sa o 2. miesto')).toBeTruthy();
    cleanup();
    playerGet.mockResolvedValue(okJson(pageData({ group: null, nextMatch: null })));
    renderInRouter();
    expect(await screen.findByText('Skupina ešte nie je zverejnená.')).toBeTruthy();
    expect(screen.getByText('Ďalší zápas zatiaľ nie je určený.')).toBeTruthy();
  });

  it('DSH-006 AC1: while the card loads it says so', () => {
    storePersonalLink(TOKEN);
    playerGet.mockReturnValue(new Promise(() => undefined));
    renderInRouter();
    return waitFor(() => expect(screen.getByRole('status').textContent).toBe('Načítavame tvoju kartu…'));
  });

  it('DSH-006 AC1: a failed load is an error with a retry, never an empty card, and keeps the link', async () => {
    storePersonalLink(TOKEN);
    playerGet.mockRejectedValueOnce(new RpcError(503, 'UNAVAILABLE' as never));
    renderInRouter();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Stránku sa nepodarilo načítať');
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toContain(TOKEN);
    fireEvent.click(within(alert).getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByRole('heading', { name: 'Mária Kováčová' })).toBeTruthy();
  });

  it('DSH-006 AC1: a link the server no longer knows (404 NOT_FOUND) is forgotten and the tab says so', async () => {
    storePersonalLink(TOKEN);
    playerGet.mockRejectedValue(new RpcError(404, 'NOT_FOUND'));
    renderInRouter();
    expect(await screen.findByRole('heading', { name: 'Odkaz už nie je platný' })).toBeTruthy();
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBeNull();
  });
});

describe('DSH-006 AC2: when called, a banner shows the table and opponent', () => {
  it('DSH-006 AC2: the called banner names the table and the opponent', async () => {
    storePersonalLink(TOKEN);
    playerGet.mockResolvedValue(
      okJson(pageData({ called: { matchId: 'm2', tableLabel: '4', opponent: { id: 'p3', name: 'Lucia Szabová' } } })),
    );
    renderInRouter();
    const banner = await screen.findByRole('alert');
    expect(banner.textContent).toContain('TVOJ ZÁPAS JE VYHLÁSENÝ');
    expect(banner.textContent).toContain('Stôl 4');
    expect(banner.textContent).toContain('Proti: Lucia Szabová');
  });

  it('DSH-001 AC2: the tab follows the tables of open matches, and a live refresh shows the call', async () => {
    storePersonalLink(TOKEN);
    const { queryClient, live } = renderInRouter();
    await screen.findByRole('heading', { name: 'Mária Kováčová' });
    await waitFor(() => expect(live.watched.at(-1)).toEqual(['t4']));
    expect(screen.queryByRole('alert')).toBeNull();
    playerGet.mockResolvedValue(
      okJson(pageData({ called: { matchId: 'm2', tableLabel: '4', opponent: { id: 'p3', name: 'Lucia Szabová' } } })),
    );
    // what refreshTargets does for any refresh event (lib/live/keys.ts)
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: liveKeys.player() });
    });
    expect((await screen.findByRole('alert')).textContent).toContain('Stôl 4');
    // the token is never part of a query key
    const keys = queryClient.getQueryCache().getAll().map((q) => JSON.stringify(q.queryKey));
    expect(keys.join(' ')).not.toContain(TOKEN);
  });
});

describe('DSH-001 AC3 / PRV-001: the Player view tab shows names and never age or sex', () => {
  it('DSH-001 AC3: fields the public answer must not carry never reach the screen', async () => {
    storePersonalLink(TOKEN);
    playerGet.mockResolvedValue(
      okJson(pageData({ player: { id: 'p-self', name: 'Mária Kováčová', withdrawn: false, age: 13, sex: 'F', birthYear: 2013, phone: '+421900000000' } })),
    );
    const { container } = renderInRouter();
    await screen.findByRole('heading', { name: 'Mária Kováčová' });
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/\b13\b|2013|\+421|vek\b|pohlavie|rokov/i);
    const leaves = [...container.querySelectorAll('*')].filter((el) => el.children.length === 0);
    expect(leaves.map((el) => el.textContent?.trim())).not.toContain('F');
  });
});

describe('ADM-019 AC5: the Hráč tab carries the same note from the personal link', () => {
  it('ADM-019 AC5: an ineligible player reads "Hráš mimo postupu" next to the group position', async () => {
    storePersonalLink(TOKEN);
    playerGet.mockResolvedValue(okJson(pageData({ ineligible: true })));
    renderInRouter();
    await screen.findByRole('heading', { name: 'Mária Kováčová' });
    expect(screen.getByText('Hráš mimo postupu')).toBeTruthy();
    // The mark itself and the word "klub" stay admin-only (PRV-001 item 5).
    expect(document.body.textContent ?? '').not.toMatch(/klub/i);
  });

  it('ADM-019 AC5: a player who is not ineligible sees no note', async () => {
    storePersonalLink(TOKEN);
    playerGet.mockResolvedValue(okJson(pageData()));
    renderInRouter();
    await screen.findByRole('heading', { name: 'Mária Kováčová' });
    expect(screen.queryByText('Hráš mimo postupu')).toBeNull();
  });

  it('ADM-019 AC5: without a group yet, the note waits for the group position', async () => {
    storePersonalLink(TOKEN);
    playerGet.mockResolvedValue(okJson(pageData({ ineligible: true, group: null })));
    renderInRouter();
    await screen.findByRole('heading', { name: 'Mária Kováčová' });
    expect(screen.queryByText('Hráš mimo postupu')).toBeNull();
  });
});
