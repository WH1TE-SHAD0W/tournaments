// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { DivisionsScreen } from '../DivisionsScreen';

/**
 * ADM-019 item 3 (DIV-004 item 5): the start confirmation warns when club players would be more than a quarter of a
 * group. Synthetic names (docs/05-slovak.md); the division is drawn into two groups of four, so the confirmation
 * knows the planned sizes and who is already placed.
 */
const NAMES = ['Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová', 'Ján Varga', 'Katarína Molnárová', 'Jozef Horváth'];
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** `clubIds` carry the mark; the eight players sit in two drawn groups of four, A then B. */
function fakeServer(clubIds: readonly string[]) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'GET' && url.pathname === '/api/admin/divisions') {
      return reply(200, [{ id: 'd-zeny', name: 'Ženy', minAge: 18, maxAge: 99, sexRule: 'female', stage: 'pool', bestOfOverrides: {} }]);
    }
    if (method === 'GET' && url.pathname === '/api/admin/players') {
      return reply(200, {
        players: NAMES.map((name, index) => ({
          id: `p-${index}`,
          name,
          age: 30,
          sex: 'F',
          status: 'active',
          arrivedAt: '2026-12-29T07:30:00.000Z',
          source: 'qr',
          divisionId: 'd-zeny',
          phone: null,
          email: null,
          clubPlayer: clubIds.includes(`p-${index}`),
        })),
      });
    }
    if (method === 'GET' && /^\/api\/admin\/divisions\/[^/]+\/groups$/.test(url.pathname)) {
      return reply(200, [0, 1].map((group) => ({
        id: `g-${group}`,
        name: `Skupina ${group === 0 ? 'A' : 'B'}`,
        locked: false,
        pinned: false,
        // Drawn, not placed by hand: the start keeps every place and fills the rest (DIV-011 item 8).
        members: [0, 1, 2, 3].map((seat) => ({ playerId: `p-${group * 4 + seat}`, name: NAMES[group * 4 + seat], position: seat + 1, pinned: false, preAssigned: false })),
      })));
    }
    throw new Error(`unexpected ${method} ${url.pathname}`);
  }));
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><DivisionsScreen /></QueryClientProvider>);
}

/** Opens the start confirmation of the one division and waits for the preview to be read. */
async function openStart(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Spustiť kategóriu' }));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByTestId('start-preview');
  return dialog;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ADM-019 AC3: the start confirmation warns about the club players\' share of a group', () => {
  it('ADM-019 AC3: a group with 2 of its 4 places taken by club players is named, and the start is not blocked', async () => {
    // Two club players in Skupina A, one in Skupina B: A alone is over the quarter; the division is over too (3 > 2).
    fakeServer(['p-0', 'p-1', 'p-4']);
    renderScreen();
    const dialog = await openStart();
    await waitFor(() =>
      expect(within(dialog).getByText('Skupina A: hráči klubu sú viac ako štvrtina skupiny. Môžete kategóriu spustiť aj tak a skupiny potom upraviť ručne.')).toBeInTheDocument(),
    );
    expect(within(dialog).queryByText(/Skupina B: hráči klubu/)).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Spustiť kategóriu' })).toBeEnabled();
  });

  it('ADM-019 AC3: the division warning gives the club count and the largest number the planned groups hold', async () => {
    fakeServer(['p-0', 'p-1', 'p-4']);
    renderScreen();
    const dialog = await openStart();
    await waitFor(() =>
      expect(
        within(dialog).getByText('Hráčov klubu je 3, pri tomto rozdelení skupín ich môže byť najviac 2. Niektorá skupina bude mať viac ako štvrtinu.'),
      ).toBeInTheDocument(),
    );
  });

  it('ADM-019 AC3: one club player in each group of four is not over the quarter, so the confirmation says nothing', async () => {
    fakeServer(['p-0', 'p-4']);
    renderScreen();
    const dialog = await openStart();
    await waitFor(() => expect(within(dialog).getByText(/Spustenie rozdelí/)).toBeInTheDocument());
    expect(within(dialog).queryByText(/hráči klubu/)).toBeNull();
    expect(within(dialog).queryByText(/Hráčov klubu je/)).toBeNull();
  });
});
