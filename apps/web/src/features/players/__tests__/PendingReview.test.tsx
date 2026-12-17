// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';

// Synthetic players (Slovak sample names, docs/05-slovak.md); the hashes are fake. `createdAt` is the registration time.
interface FakePlayer {
  id: string;
  name: string;
  age: number | null;
  sex: string | null;
  phone: null;
  email: null;
  personalTokenHash: string;
  status: string;
  source: string;
  divisionId: string | null;
  divisionManual: boolean;
  isDuplicate: boolean;
  createdAt: string;
  updatedAt: string;
}

const base = { phone: null, email: null, personalTokenHash: 'hash-not-real', source: 'qr', divisionId: null, divisionManual: false, isDuplicate: false, updatedAt: '2026-12-01T08:00:00.000Z' } as const;
const PLAYERS: FakePlayer[] = [
  { ...base, id: 'p1', name: 'Mária Kováčová', age: 34, sex: 'F', status: 'active', createdAt: '2026-12-01T08:00:00.000Z' },
  { ...base, id: 'p2', name: 'Lucia Horváthová', age: 29, sex: 'F', status: 'pending', source: 'qr', createdAt: '2026-12-03T09:00:00.000Z' },
  { ...base, id: 'p3', name: 'Ján Varga', age: 12, sex: 'M', status: 'waitlist', source: 'qr', createdAt: '2026-12-02T09:00:00.000Z' },
  { ...base, id: 'p4', name: 'Martin Tóth', age: 41, sex: 'M', status: 'pending', source: 'qr', createdAt: '2026-12-02T07:00:00.000Z' },
];
const DIVISIONS = [{ id: 'd1', name: 'Muži 18–35', stage: 'groups' }];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * One answer to an accept: a status and body; `'lost'` (no answer); `'saved-lost'` (the server saved it, the answer is lost);
 * `undefined` (the server's normal answer: the player is accepted); or a promise of one of them (to hold a request open).
 */
type AcceptAnswer = { status: number; body: unknown } | 'lost' | 'saved-lost' | undefined | Promise<{ status: number; body: unknown } | 'lost' | 'saved-lost' | undefined>;

/**
 * The fake server for the review. Accepts are answered from `accepts[id]` in order; when the list is empty the server
 * accepts (status active, like the real server). The list and the accept share one copy of the players, as the server does.
 * `state.failList` makes the list answer 500.
 */
function fakeServer(opts: { players?: FakePlayer[]; accepts?: Record<string, AcceptAnswer[]> } = {}) {
  const db: FakePlayer[] = (opts.players ?? PLAYERS).map((p) => ({ ...p }));
  const accepts: Record<string, AcceptAnswer[]> = Object.fromEntries(Object.entries(opts.accepts ?? {}).map(([id, list]) => [id, [...list]]));
  const acceptCalls: Array<{ id: string; requestId: string | null }> = [];
  const state = { failList: false };
  const m = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/public/tournament') {
      return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: DIVISIONS });
    }
    // REG-004 AC2: the possible-duplicates section reads its own route; these tests have no pair to show.
    if (url.pathname === '/api/admin/players/duplicates' && method === 'GET') return reply(200, { pairs: [] });
    if (url.pathname === '/api/admin/players' && method === 'GET') {
      if (state.failList) return reply(500, { code: 'INTERNAL_ERROR' });
      // The search is answered by the server, as in the real list (ADM-003 AC2).
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      return reply(200, { players: db.filter((p) => p.name.toLowerCase().includes(q)).map((p) => ({ ...p })) });
    }
    const accept = /^\/api\/admin\/players\/([^/]+)\/accept$/.exec(url.pathname);
    if (accept && method === 'POST') {
      acceptCalls.push({ id: accept[1], requestId: new Headers(init?.headers).get('X-Request-ID') });
      const next = accepts[accept[1]]?.shift();
      // `undefined` (or no entry) is the server's normal answer: the player is accepted below.
      const answer = next === undefined ? undefined : await next;
      if (answer === 'saved-lost') {
        const saved = db.find((p) => p.id === accept[1]);
        if (saved) saved.status = 'active';
        throw new TypeError('Failed to fetch');
      }
      if (answer === 'lost') throw new TypeError('Failed to fetch');
      if (answer) return reply(answer.status, answer.body);
      const target = db.find((p) => p.id === accept[1]);
      if (!target) return reply(404, { code: 'NOT_FOUND' });
      target.status = 'active';
      return reply(200, { player: { id: target.id, status: target.status } });
    }
    const withdraw = /^\/api\/admin\/players\/([^/]+)\/withdraw$/.exec(url.pathname);
    if (withdraw && method === 'POST') {
      const target = db.find((p) => p.id === withdraw[1]);
      if (!target) return reply(404, { code: 'NOT_FOUND' });
      target.status = 'withdrawn';
      target.divisionId = null;
      return reply(200, { player: { ...target } });
    }
    throw new Error(`unexpected ${method} ${url.pathname}`);
  });
  vi.stubGlobal('fetch', m);
  return { db, acceptCalls, state };
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PlayersScreen />
    </QueryClientProvider>,
  );
  return client;
}

/** The review item of one waiting player (the name is also in the table, so the review is searched by its own list). */
async function reviewItem(name: string): Promise<HTMLElement> {
  await waitFor(() => {
    const item = Array.from(document.querySelectorAll<HTMLElement>('li.admin-review-item')).find((li) => li.textContent?.includes(name));
    expect(item).toBeDefined();
  });
  return Array.from(document.querySelectorAll<HTMLElement>('li.admin-review-item')).find((li) => li.textContent?.includes(name))!;
}

const tableOf = () => screen.getByRole('table');
const acceptButton = (item: HTMLElement) => within(item).getByRole('button', { name: /Prijať hráča|Prijíma sa/ });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('REG-005 AC2: the admin reviews the pending and waitlisted players', () => {
  it('REG-005 AC2: the review lists the waiting players, oldest registration first, and counts them without a search', async () => {
    fakeServer();
    renderScreen();
    await reviewItem('Martin Tóth');
    const names = Array.from(document.querySelectorAll('li.admin-review-item')).map((li) => li.querySelector('strong')?.textContent);
    expect(names).toEqual(['Martin Tóth', 'Ján Varga', 'Lucia Horváthová']);
    expect(screen.getByText('Na rozhodnutie čakajú 3 hráči.')).toBeInTheDocument();
    // The status is marked on each card: the two kinds of waiting are told apart.
    expect(within(await reviewItem('Ján Varga')).getByText('Na čakacej listine')).toBeInTheDocument();
    expect(within(await reviewItem('Martin Tóth')).getByText('Čaká na schválenie')).toBeInTheDocument();
    // Each button is named with its player, like the table's buttons.
    expect(within(await reviewItem('Martin Tóth')).getByRole('button', { name: 'Prijať hráča Martin Tóth' })).toBeInTheDocument();
  });

  it('REG-005 AC2: with nobody waiting the review shows only a quiet line', async () => {
    fakeServer({ players: PLAYERS.map((p) => ({ ...p, status: 'active' })) });
    renderScreen();
    expect(await screen.findByText('Nikto nečaká na prijatie.')).toBeInTheDocument();
    expect(document.querySelector('.admin-review-list')).toBeNull();
  });

  it('REG-005 AC2: a waiting player with no age and no sex says so, and does not show a dash', async () => {
    const unknown = { ...base, id: 'p5', name: 'Eva Baláková', age: null, sex: null, status: 'pending', createdAt: '2026-12-04T09:00:00.000Z' } as FakePlayer;
    fakeServer({ players: [...PLAYERS, unknown] });
    renderScreen();
    const item = await reviewItem('Eva Baláková');
    expect(within(item).getByText('Vek: neuvedený')).toBeInTheDocument();
    expect(within(item).getByText('Pohlavie: neuvedené')).toBeInTheDocument();
  });

  it('REG-005 AC2: the review does not follow the search or the division filter', async () => {
    fakeServer();
    renderScreen();
    await reviewItem('Martin Tóth');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Hľadať hráča podľa mena' }), { target: { value: 'Mária' } });
    await waitFor(() => expect(within(tableOf()).queryByText('Martin Tóth')).toBeNull());
    expect(document.querySelectorAll('li.admin-review-item')).toHaveLength(3);
  });

  it('REG-005 AC2: accepting moves the player out of the review into the table as active, and says who was accepted', async () => {
    const { db } = fakeServer();
    renderScreen();
    fireEvent.click(acceptButton(await reviewItem('Martin Tóth')));
    expect(await screen.findByText('Hráč bol prijatý do turnaja: Martin Tóth.')).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll('li.admin-review-item')).toHaveLength(2));
    // The table shows the player as the server now has him.
    await waitFor(() => expect(within(tableOf()).getByText('Martin Tóth').closest('tr')).toHaveTextContent('Aktívny'));
    expect(db.find((p) => p.id === 'p4')?.status).toBe('active');
    // The notice takes the focus: nothing had the focus, so it is the admin's next place.
    expect(screen.getByText('Hráč bol prijatý do turnaja: Martin Tóth.')).toHaveFocus();
  });

  it('REG-005 AC2: REGISTRATION_FULL says the cap must be raised first, and the row stays for a later try', async () => {
    fakeServer({ accepts: { p4: [{ status: 409, body: { code: 'REGISTRATION_FULL' } }] } });
    renderScreen();
    fireEvent.click(acceptButton(await reviewItem('Martin Tóth')));
    expect(await within(await reviewItem('Martin Tóth')).findByRole('alert')).toHaveTextContent('Turnaj je plný, preto hráča nemožno prijať. Najprv treba zvýšiť limit hráčov.');
    expect(acceptButton(await reviewItem('Martin Tóth'))).toBeEnabled();
  });

  it('REG-005 AC2: a player withdrawn meanwhile is refused with INVALID_STATE; the refusal stays by his name after his row has gone', async () => {
    const { db } = fakeServer({ accepts: { p4: [{ status: 409, body: { code: 'INVALID_STATE' } }] } });
    renderScreen();
    await reviewItem('Martin Tóth');
    // Another admin withdrew him meanwhile: the server's list has it, the screen's copy does not know it yet.
    db.find((p) => p.id === 'p4')!.status = 'withdrawn';
    fireEvent.click(acceptButton(await reviewItem('Martin Tóth')));
    // The row goes when the list is read again; the refusal is still on the screen, with his name.
    expect(await screen.findByText('Martin Tóth: Hráč bol medzitým odhlásený, preto ho nemožno prijať. Zoznam sa obnovuje.')).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll('li.admin-review-item')).toHaveLength(2));
    expect(screen.getByText('Martin Tóth: Hráč bol medzitým odhlásený, preto ho nemožno prijať. Zoznam sa obnovuje.')).toBeInTheDocument();
  });

  it('REG-005 AC2: a lost answer that the server saved is read again, and the player is said to be accepted', async () => {
    fakeServer({ accepts: { p4: ['saved-lost'] } });
    renderScreen();
    fireEvent.click(acceptButton(await reviewItem('Martin Tóth')));
    expect(await screen.findByText('Hráč bol prijatý do turnaja: Martin Tóth.')).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll('li.admin-review-item')).toHaveLength(2));
    expect(screen.queryByText(/nie je isté, či sa hráč prijal/)).toBeNull();
  });

  it('REG-005 AC2: a player the server no longer has (404) is said to be gone', async () => {
    fakeServer({ accepts: { p4: [{ status: 404, body: { code: 'NOT_FOUND' } }] } });
    renderScreen();
    fireEvent.click(acceptButton(await reviewItem('Martin Tóth')));
    expect(await within(await reviewItem('Martin Tóth')).findByRole('alert')).toHaveTextContent('Hráč sa v turnaji nenašiel. Zoznam sa obnovuje.');
  });

  it('REG-005 AC2: an ended admin session (401) is said as the sign-in text', async () => {
    fakeServer({ accepts: { p4: [{ status: 401, body: { code: 'UNAUTHORIZED' } }] } });
    renderScreen();
    fireEvent.click(acceptButton(await reviewItem('Martin Tóth')));
    expect(await within(await reviewItem('Martin Tóth')).findByRole('alert')).toHaveTextContent('Na túto akciu je potrebné prihlásenie.');
  });

  it('REG-005 AC2: an answer that never came says so, and the repeat carries the same request id; the server saves it once', async () => {
    const { acceptCalls, db } = fakeServer({ accepts: { p4: ['lost'] } });
    renderScreen();
    fireEvent.click(acceptButton(await reviewItem('Martin Tóth')));
    expect(await within(await reviewItem('Martin Tóth')).findByRole('alert')).toHaveTextContent('nie je isté, či sa hráč prijal');
    fireEvent.click(acceptButton(await reviewItem('Martin Tóth')));
    expect(await screen.findByText('Hráč bol prijatý do turnaja: Martin Tóth.')).toBeInTheDocument();
    const ids = acceptCalls.filter((c) => c.id === 'p4').map((c) => c.requestId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBe(ids[0]);
    expect(db.find((p) => p.id === 'p4')?.status).toBe('active');
  });

  it('REG-005 AC2: a player who was already accepted (by another admin) is not an error: the answer is the same', async () => {
    const { db } = fakeServer();
    renderScreen();
    await reviewItem('Martin Tóth');
    // The server has him active already; the screen still shows him waiting.
    db.find((p) => p.id === 'p4')!.status = 'active';
    fireEvent.click(acceptButton(await reviewItem('Martin Tóth')));
    expect(await screen.findByText('Hráč bol prijatý do turnaja: Martin Tóth.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('REG-005 AC2: two accepts at once on different rows keep their own messages and their own state', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    fakeServer({
      accepts: {
        // Martin's answer waits until the test releases it; Ján's is refused at once.
        p4: [held.then(() => undefined)],
        p3: [{ status: 409, body: { code: 'REGISTRATION_FULL' } }],
      },
    });
    renderScreen();
    fireEvent.click(acceptButton(await reviewItem('Martin Tóth')));
    fireEvent.click(acceptButton(await reviewItem('Ján Varga')));
    // Ján's refusal shows on his row only, while Martin's button is still busy.
    expect(await within(await reviewItem('Ján Varga')).findByRole('alert')).toHaveTextContent('Turnaj je plný');
    expect(within(await reviewItem('Martin Tóth')).queryByRole('alert')).toBeNull();
    expect(acceptButton(await reviewItem('Martin Tóth'))).toBeDisabled();
    await act(async () => release());
    expect(await screen.findByText('Hráč bol prijatý do turnaja: Martin Tóth.')).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll('li.admin-review-item')).toHaveLength(2));
    expect(within(await reviewItem('Ján Varga')).queryByRole('alert')).not.toBeNull();
  });

  it('REG-005 AC2: the accepted notice does not take the focus out of an open dialog', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    fakeServer({ accepts: { p4: [held.then(() => undefined)] } });
    renderScreen();
    fireEvent.click(acceptButton(await reviewItem('Martin Tóth')));
    // While Martin's accept is held, the refusal of Ján opens the withdraw dialog.
    fireEvent.click(within(await reviewItem('Ján Varga')).getByRole('button', { name: 'Neprijať hráča Ján Varga' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
    await act(async () => release());
    expect(await screen.findByText('Hráč bol prijatý do turnaja: Martin Tóth.')).toBeInTheDocument();
    // The focus stays in the dialog, where the admin is.
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
  });

  it('REG-005 AC2: refusing a waiting player opens the withdraw dialog with the text for a player who was never in the pool', async () => {
    const { db } = fakeServer();
    renderScreen();
    fireEvent.click(within(await reviewItem('Martin Tóth')).getByRole('button', { name: 'Neprijať hráča Martin Tóth' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Neprijať hráča Martin Tóth?');
    expect(within(dialog).queryByText(/skupiny kategórie|skupiny aj z kategórie/)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Neprijať hráča' }));
    await waitFor(() => expect(db.find((p) => p.id === 'p4')?.status).toBe('withdrawn'));
    await waitFor(() => expect(document.querySelectorAll('li.admin-review-item')).toHaveLength(2));
  });

  it('REG-005 AC2: when the list says the player is active meanwhile, the open refusal dialog switches to the normal withdraw text', async () => {
    const { db } = fakeServer();
    const client = renderScreen();
    fireEvent.click(within(await reviewItem('Martin Tóth')).getByRole('button', { name: 'Neprijať hráča Martin Tóth' }));
    await screen.findByRole('dialog');
    db.find((p) => p.id === 'p4')!.status = 'active';
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['admin'] });
    });
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('Ak skupiny kategórie ešte nie sú zamknuté'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Odhlásiť hráča Martin Tóth?');
  });

  it('REG-005 AC2: a failed refresh while the rows are shown keeps the table, with a line that says the list is the last one', async () => {
    const { state } = fakeServer({ accepts: { p3: [{ status: 409, body: { code: 'REGISTRATION_FULL' } }] } });
    renderScreen();
    await reviewItem('Ján Varga');
    state.failList = true;
    fireEvent.click(acceptButton(await reviewItem('Ján Varga')));
    expect(await screen.findByText('Zoznam hráčov sa nepodarilo obnoviť. Zobrazuje sa posledný stav.')).toBeInTheDocument();
    expect(within(tableOf()).getByText('Mária Kováčová')).toBeInTheDocument();
  });

  it('REG-005 AC2: when the unfiltered list cannot be read, the review says so and offers a retry', async () => {
    const { state } = fakeServer();
    state.failList = true;
    renderScreen();
    expect(await screen.findByText('Čakajúcich hráčov sa nepodarilo načítať.')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Čakajúci hráči' })).getByRole('button', { name: 'Skúsiť znova' })).toBeInTheDocument();
  });

  it('REG-005 AC2: a waiting player has no bulk selection box, since the server moves active players only', async () => {
    fakeServer();
    renderScreen();
    await reviewItem('Martin Tóth');
    expect(within(tableOf()).queryByRole('checkbox', { name: 'Vybrať hráča Martin Tóth' })).toBeNull();
    expect(within(tableOf()).getByRole('checkbox', { name: 'Vybrať hráča Mária Kováčová' })).toBeInTheDocument();
  });
});
