// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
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

interface WithdrawCall {
  path: string;
  requestId: string | null;
}

/**
 * Fake server for the withdraw flow. `withdrawAnswers` is used in order for each withdraw request: a function returns the
 * answer, or throws to model a lost answer. After a 200 the player's status is changed, as the server does.
 */
function fakeServer(opts: { withdrawAnswers?: Array<() => Response> } = {}) {
  const db: FakePlayer[] = PLAYERS.map((p) => ({ ...p }));
  const withdraws: WithdrawCall[] = [];
  const answers = [...(opts.withdrawAnswers ?? [])];
  const m = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/public/tournament') {
      return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: DIVISIONS });
    }
    if (url.pathname === '/api/admin/players' && method === 'GET') {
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
  return { withdraws };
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
    const dialog = dialogEl();
    expect(within(dialog).getByRole('heading', { name: 'Odhlásiť hráča Mária Kováčová?' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(withdraws).toHaveLength(0);
    expect(opener).toHaveFocus();
  });

  it('REG-007 AC1: Tab from the last button goes back to the first, so focus stays in the dialog', async () => {
    fakeServer();
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    const dialog = dialogEl();
    const confirm = within(dialog).getByRole('button', { name: 'Odhlásiť hráča' });
    confirm.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    // The first button in the dialog is the header's close box.
    expect(within(dialog).getByRole('button', { name: 'Zavrieť formulár' })).toHaveFocus();
  });

  it('REG-007 AC1: confirming withdraws the player, shows him as withdrawn and says so', async () => {
    const { withdraws } = fakeServer();
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(within(dialogEl()).getByRole('button', { name: 'Odhlásiť hráča' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(withdraws).toEqual([{ path: '/api/admin/players/p1/withdraw', requestId: expect.any(String) }]);
    expect(await screen.findByText('Hráč Mária Kováčová je odhlásený.')).toBeInTheDocument();
    await waitFor(async () => expect(within(await rowOf('Mária Kováčová')).getByText('Odhlásený')).toBeInTheDocument());
    expect(within(await rowOf('Mária Kováčová')).queryByRole('button', { name: /Odhlásiť/ })).toBeNull();
  });

  it('REG-007 AC1: a withdrawn player leaves the selection, so the bulk bar no longer counts him', async () => {
    fakeServer();
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(within(row).getByRole('checkbox'));
    expect(await screen.findByText('Vybraný 1 hráč')).toBeInTheDocument();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(within(dialogEl()).getByRole('button', { name: 'Odhlásiť hráča' }));
    await waitFor(() => expect(screen.queryByText('Vybraný 1 hráč')).toBeNull());
  });

  it('REG-007 AC1 and PLT-001: a lost answer keeps the dialog open with the no-answer text; the repeat carries the same request id', async () => {
    const { withdraws } = fakeServer({ withdrawAnswers: [() => { throw new TypeError('Failed to fetch'); }] });
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(within(dialogEl()).getByRole('button', { name: 'Odhlásiť hráča' }));
    expect(await within(dialogEl()).findByRole('alert')).toHaveTextContent('Odpoveď servera nedorazila');
    fireEvent.click(within(dialogEl()).getByRole('button', { name: 'Odhlásiť hráča' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(withdraws).toHaveLength(2);
    expect(withdraws[1].requestId).toBe(withdraws[0].requestId);
  });

  it('REG-007 AC1: a player withdrawn meanwhile by another admin is an answer, not an error', async () => {
    fakeServer({ withdrawAnswers: [() => reply(200, { player: { ...PLAYERS[0], status: 'withdrawn', divisionId: null } })] });
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(within(dialogEl()).getByRole('button', { name: 'Odhlásiť hráča' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Hráč Mária Kováčová je odhlásený.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('REG-007 AC1: a player the server cannot find gets its own text and the dialog closes', async () => {
    fakeServer({ withdrawAnswers: [() => reply(404, { code: 'NOT_FOUND' })] });
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(within(dialogEl()).getByRole('button', { name: 'Odhlásiť hráča' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Hráča sa v turnaji nenašiel. Zoznam sa obnovuje a nič sa nezmenilo.')).toBeInTheDocument();
  });

  it('REG-007 AC1: another refusal says that nothing changed, with the code text', async () => {
    fakeServer({ withdrawAnswers: [() => reply(500, { code: 'INTERNAL_ERROR' })] });
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    fireEvent.click(within(dialogEl()).getByRole('button', { name: 'Odhlásiť hráča' }));
    expect(await within(dialogEl()).findByRole('alert')).toHaveTextContent('Hráč nebol odhlásený. Nič sa nezmenilo.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('REG-007 AC1: the dialog states what the server does in both cases and that it cannot be undone here', async () => {
    fakeServer();
    renderScreen();
    fireEvent.click(await withdrawButtonOf('Mária Kováčová'));
    const text = within(dialogEl()).getByText(/Ak skupiny kategórie ešte nie sú zamknuté/).parentElement!;
    expect(text).toHaveTextContent('kontumácia sa zatiaľ neudeľuje');
    expect(text).toHaveTextContent('Späť sa to na tejto obrazovke vrátiť nedá.');
  });
});
