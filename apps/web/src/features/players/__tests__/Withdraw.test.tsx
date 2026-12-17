// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';

// Synthetic players (Slovak sample names, docs/05-slovak.md); the contact fields and hashes are fake.
interface FakePlayer {
  id: string;
  name: string;
  age: number;
  sex: string;
  phone: null;
  email: null;
  status: string;
  source: string;
  divisionId: string | null;
}
const PLAYERS: FakePlayer[] = [
  { id: 'p1', name: 'Mária Kováčová', age: 34, sex: 'F', phone: null, email: null, status: 'active', source: 'qr', divisionId: 'd1' },
  { id: 'p2', name: 'Peter Novák', age: 40, sex: 'M', phone: null, email: null, status: 'active', source: 'admin', divisionId: null },
  { id: 'p3', name: 'Ján Varga', age: 12, sex: 'M', phone: null, email: null, status: 'withdrawn', source: 'qr', divisionId: null },
];
const DIVISIONS = [{ id: 'd1', name: 'Muži 18–35', stage: 'groups' }];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Answer = () => Response | Promise<Response>;

/**
 * Fake server for the withdraw flow. `withdrawAnswers` is used in order for each withdraw request: a function returns the
 * answer (or a promise of it), or throws to model a lost answer. After a 200 the player's status changes, as the server does.
 */
function fakeServer(opts: { withdrawAnswers?: Answer[] } = {}) {
  const db: FakePlayer[] = PLAYERS.map((p) => ({ ...p }));
  const withdraws: Array<{ path: string; requestId: string | null }> = [];
  /** How many times the players list was read: a refresh after a failure shows up here. */
  const lists = { count: 0 };
  const answers = [...(opts.withdrawAnswers ?? [])];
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
      lists.count += 1;
      return reply(200, { players: db.map((p) => ({ ...p })) });
    }
    const withdraw = /^\/api\/admin\/players\/([^/]+)\/withdraw$/.exec(url.pathname);
    if (withdraw && method === 'POST') {
      withdraws.push({ path: url.pathname, requestId: new Headers(init?.headers).get('X-Request-ID') });
      const next = answers.shift();
      if (next) return next();
      const target = db.find((p) => p.id === withdraw[1]);
      if (!target) return reply(404, { code: 'NOT_FOUND' });
      target.status = 'withdrawn';
      target.divisionId = null;
      return reply(200, { player: { ...target } });
    }
    throw new Error(`unexpected ${method} ${url.pathname}`);
  });
  vi.stubGlobal('fetch', m);
  return { withdraws, lists };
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

async function rowOf(name: string) {
  const cell = await screen.findByText(name);
  return cell.closest('tr')!;
}

const withdrawButtonOf = async (name: string) => within(await rowOf(name)).getByRole('button', { name: `Odhlásiť hráča ${name}` });
const dialogEl = () => screen.getByRole('dialog');
const confirmIn = () => within(dialogEl()).getByRole('button', { name: 'Odhlásiť hráča' });
const cancelIn = () => within(dialogEl()).getByRole('button', { name: 'Zrušiť' });

describe('REG-007 AC1: the admin withdraws a player with a confirmation (#290)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('REG-007 AC1: an active player has a withdraw action and a selection box; a withdrawn player has neither', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    expect(await withdrawButtonOf('Mária Kováčová')).toBeInTheDocument();
    const withdrawnRow = await rowOf('Ján Varga');
    expect(within(withdrawnRow).queryByRole('button', { name: /Odhlásiť/ })).toBeNull();
    expect(within(withdrawnRow).queryByRole('checkbox')).toBeNull();
    expect(within(withdrawnRow).getByText('Odhlásený')).toBeInTheDocument();
  });

  it('REG-007 AC1: the dialog names the player, starts on Cancel, and Escape closes it without a request', async () => {
    const { withdraws } = fakeServer();
    renderScreen();
    const opener = await withdrawButtonOf('Mária Kováčová');
    fireEvent.click(opener);
    expect(within(dialogEl()).getByRole('heading', { name: 'Odhlásiť hráča Mária Kováčová?' })).toBeInTheDocument();
    expect(cancelIn()).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(withdraws).toHaveLength(0);
    expect(opener).toHaveFocus();
  });

  it('REG-007 AC1: Tab from the last button goes to the first, and Shift+Tab from the first goes to the last', async () => {
    fakeServer();
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    const items = within(dialogEl()).getAllByRole('button');
    const first = items[0];
    const last = items[items.length - 1];
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
  });

  it('REG-007 AC1: while the request runs, Escape does nothing and the buttons are off; Tab stays in the dialog', async () => {
    let release: (r: Response) => void = () => undefined;
    const gate = new Promise<Response>((resolve) => {
      release = resolve;
    });
    fakeServer({ withdrawAnswers: [() => gate] });
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(confirmIn());
    expect(await within(dialogEl()).findByRole('button', { name: 'Odhlasuje sa…' })).toBeDisabled();
    expect(cancelIn()).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    await act(async () => release(reply(200, { player: { ...PLAYERS[0], status: 'withdrawn', divisionId: null } })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('REG-007 AC1: confirming withdraws the player, shows him as withdrawn and says so; the notice takes the focus', async () => {
    const { withdraws } = fakeServer();
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(confirmIn());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(withdraws).toEqual([{ path: '/api/admin/players/p1/withdraw', requestId: expect.any(String) }]);
    const notice = await screen.findByText('Hráč Mária Kováčová je odhlásený.');
    expect(notice).toHaveFocus();
    await waitFor(async () => expect(within(await rowOf('Mária Kováčová')).getByText('Odhlásený')).toBeInTheDocument());
    expect(within(await rowOf('Mária Kováčová')).queryByRole('button', { name: /Odhlásiť/ })).toBeNull();
  });

  it.each([
    [{ walkovers: 1, matchesInPlay: 0 }, 'Hráč Mária Kováčová je odhlásený. 1 zápas sa zmenil na kontumačnú výhru pre súpera.'],
    [{ walkovers: 3, matchesInPlay: 1 }, 'Hráč Mária Kováčová je odhlásený. 3 zápasy sa zmenili na kontumačnú výhru pre súperov. 1 zápas sa ešte hrá; dokončí ho rozhodca.'],
    [{ walkovers: 5, matchesInPlay: 0 }, 'Hráč Mária Kováčová je odhlásený. 5 zápasov sa zmenilo na kontumačnú výhru pre súperov.'],
    [{ walkovers: 0, matchesInPlay: 0 }, 'Hráč Mária Kováčová je odhlásený.'],
  ])('DIV-009 AC2: the notice says what happened to the matches, and only where there were some: %o', async (counts, text) => {
    fakeServer({ withdrawAnswers: [() => reply(200, { player: { ...PLAYERS[0], status: 'withdrawn' }, ...counts, matchesWithoutOpponent: 0, matchesInClosedDivision: 0 })] });
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(confirmIn());
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('REG-007 AC1: a withdrawn player leaves the selection, so the bulk bar no longer counts him', async () => {
    fakeServer();
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(within(row).getByRole('checkbox'));
    expect(await screen.findByText('Vybraný 1 hráč')).toBeInTheDocument();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(confirmIn());
    await waitFor(() => expect(screen.queryByText('Vybraný 1 hráč')).toBeNull());
  });

  it('REG-007 AC1: the header box counts only players who have a box; a withdrawn row is not selected by it', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Ján Varga');
    const header = screen.getAllByRole('columnheader')[0];
    fireEvent.click(within(header).getByRole('checkbox', { name: 'Vybrať všetkých zobrazených hráčov' }));
    expect(await screen.findByText('Vybraní 2 hráči')).toBeInTheDocument();
    expect(within(header).getByRole('checkbox', { name: 'Vybrať všetkých zobrazených hráčov' })).toBeChecked();
    expect(within(await rowOf('Ján Varga')).queryByRole('checkbox')).toBeNull();
  });

  it('REG-007 AC1 and PLT-001: a lost answer keeps the dialog open with the unknown-result text, reads the lists again; the repeat carries the same request id', async () => {
    const { withdraws, lists } = fakeServer({ withdrawAnswers: [() => { throw new TypeError('Failed to fetch'); }] });
    renderScreen();
    await rowOf('Mária Kováčová');
    const before = lists.count;
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(confirmIn());
    expect(await within(dialogEl()).findByRole('alert')).toHaveTextContent('Nie je isté, či sa hráč odhlásil');
    await waitFor(() => expect(lists.count).toBeGreaterThan(before));
    expect(cancelIn()).toHaveFocus();
    fireEvent.click(confirmIn());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(withdraws).toHaveLength(2);
    expect(withdraws[1].requestId).toBe(withdraws[0].requestId);
  });

  it('REG-007 AC1: a 409 REQUEST_IN_PROGRESS and a 520 are unknown results, not refusals: no "nothing changed" text', async () => {
    fakeServer({ withdrawAnswers: [() => reply(409, { code: 'REQUEST_IN_PROGRESS' }), () => reply(520, { code: 'INTERNAL_ERROR' })] });
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(confirmIn());
    const alert = await within(dialogEl()).findByRole('alert');
    expect(alert).toHaveTextContent('Nie je isté, či sa hráč odhlásil');
    expect(alert).not.toHaveTextContent('Nič sa nezmenilo');
    fireEvent.click(confirmIn());
    await waitFor(() => expect(within(dialogEl()).getByRole('alert')).toHaveTextContent('Nie je isté, či sa hráč odhlásil'));
  });

  it('REG-007 AC1: a player withdrawn meanwhile by another admin is an answer, not an error', async () => {
    fakeServer({ withdrawAnswers: [() => reply(200, { player: { ...PLAYERS[0], status: 'withdrawn', divisionId: null } })] });
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(confirmIn());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Hráč Mária Kováčová je odhlásený.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('REG-007 AC1: a player the server cannot find gets its own text and the dialog closes', async () => {
    fakeServer({ withdrawAnswers: [() => reply(404, { code: 'NOT_FOUND' })] });
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(confirmIn());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Hráč sa v turnaji nenašiel. Zoznam sa obnovuje.')).toBeInTheDocument();
  });

  it('REG-007 AC1: another refusal says that nothing changed, with the code text; the dialog stays and gets the focus back', async () => {
    const { lists } = fakeServer({ withdrawAnswers: [() => reply(400, { code: 'VALIDATION_ERROR' })] });
    renderScreen();
    await rowOf('Mária Kováčová');
    const before = lists.count;
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(confirmIn());
    const alert = await within(dialogEl()).findByRole('alert');
    expect(alert).toHaveTextContent('Hráč nebol odhlásený. Nič sa nezmenilo.');
    expect(cancelIn()).toHaveFocus();
    await waitFor(() => expect(lists.count).toBeGreaterThan(before));
  });

  it('REG-007 AC1: the dialog states what the server does in both cases and that it cannot be undone here', async () => {
    fakeServer();
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    const text = within(dialogEl()).getByText(/Ak skupiny kategórie ešte nie sú zamknuté/).parentElement!;
    expect(text).toHaveTextContent('vyhrajú súperi kontumačne');
    expect(text).toHaveTextContent('Späť sa to na tejto obrazovke vrátiť nedá.');
  });
});
