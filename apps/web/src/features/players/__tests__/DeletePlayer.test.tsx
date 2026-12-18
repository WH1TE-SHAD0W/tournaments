// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';

// Synthetic players (Slovak sample names, docs/05-slovak.md); no contact data.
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
  createdAt: string;
  updatedAt: string;
}
const V1 = '2026-12-10T08:00:00.123Z';
const V2 = '2026-12-10T09:30:00.456Z';
const PLAYERS: FakePlayer[] = [
  { id: 'p1', name: 'Mária Kováčová', age: 34, sex: 'F', phone: null, email: null, status: 'active', source: 'qr', divisionId: 'd1', createdAt: V1, updatedAt: V1 },
  { id: 'p2', name: 'Peter Novák', age: 40, sex: 'M', phone: null, email: null, status: 'active', source: 'admin', divisionId: null, createdAt: V1, updatedAt: V1 },
  { id: 'p3', name: 'Ján Varga', age: 12, sex: 'M', phone: null, email: null, status: 'withdrawn', source: 'qr', divisionId: null, createdAt: V1, updatedAt: V1 },
];
const DIVISIONS = [{ id: 'd1', name: 'Muži 18–35', stage: 'groups' }];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Answers a delete request; `db` is the fake server's list, so an answer can change it as the server would. */
type Answer = (db: FakePlayer[], id: string) => Response | Promise<Response>;

/**
 * Fake server for the delete flow. `deleteAnswers` is used in order for each delete request; it may throw to model a
 * lost answer. Without one, the server checks the version like the real route: 404 for an unknown id, 409 STALE_VERSION
 * for an old version, else the record is removed and the answer is `{ mode: 'removed', anonymisedAuditEntries: 0 }`.
 */
function fakeServer(opts: { deleteAnswers?: Answer[] } = {}) {
  const db: FakePlayer[] = PLAYERS.map((p) => ({ ...p }));
  const deletes: Array<{ path: string; requestId: string | null; body: unknown }> = [];
  const lists = { count: 0 };
  const answers = [...(opts.deleteAnswers ?? [])];
  const m = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/public/tournament') {
      return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: DIVISIONS });
    }
    if (url.pathname === '/api/admin/players/duplicates' && method === 'GET') return reply(200, { pairs: [] });
    if (url.pathname === '/api/admin/players' && method === 'GET') {
      lists.count += 1;
      return reply(200, { players: db.map((p) => ({ ...p })) });
    }
    const del = /^\/api\/admin\/players\/([^/]+)\/delete$/.exec(url.pathname);
    if (del && method === 'POST') {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      deletes.push({ path: url.pathname, requestId: new Headers(init?.headers).get('X-Request-ID'), body });
      const next = answers.shift();
      if (next) return next(db, del[1]);
      const index = db.findIndex((p) => p.id === del[1]);
      if (index < 0) return reply(404, { code: 'NOT_FOUND' });
      if ((body as { version?: string }).version !== db[index].updatedAt) return reply(409, { code: 'STALE_VERSION', field: 'version' });
      db.splice(index, 1);
      return reply(200, { mode: 'removed', anonymisedAuditEntries: 0 });
    }
    throw new Error(`unexpected ${method} ${url.pathname}`);
  });
  vi.stubGlobal('fetch', m);
  return { db, deletes, lists };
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

const deleteButtonOf = async (name: string) => within(await rowOf(name)).getByRole('button', { name: `Vymazať údaje hráča ${name}` });
const dialogEl = () => screen.getByRole('dialog');
const confirmIn = () => within(dialogEl()).getByRole('button', { name: 'Vymazať údaje' });
const cancelIn = () => within(dialogEl()).getByRole('button', { name: 'Zrušiť' });

describe('PRV-004 AC1: the admin deletes a player\'s data after a confirmation that names them (#397)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('PRV-004 AC1: every player, withdrawn ones too, has a delete action in their row', async () => {
    fakeServer();
    renderScreen();
    for (const player of PLAYERS) expect(await deleteButtonOf(player.name)).toBeInTheDocument();
  });

  it('PRV-004 AC1: the dialog names the player, says the delete cannot be undone, starts on Cancel and confirms with the danger button', async () => {
    fakeServer();
    renderScreen();
    fireEvent.click(await deleteButtonOf('Mária Kováčová'));
    const dialog = dialogEl();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByRole('heading', { name: 'Vymazať údaje hráča Mária Kováčová?' })).toBeInTheDocument();
    expect(dialog).toHaveAccessibleName('Vymazať údaje hráča Mária Kováčová?');
    expect(within(dialog).getByText('Vymazanie sa nedá vrátiť späť.')).toBeInTheDocument();
    expect(cancelIn()).toHaveFocus();
    expect(confirmIn()).toHaveClass('admin-danger-button');
  });

  it('PRV-004 AC1: Cancel closes the dialog without a request and gives the focus back to the row button', async () => {
    const { deletes } = fakeServer();
    renderScreen();
    const opener = await deleteButtonOf('Mária Kováčová');
    fireEvent.click(opener);
    fireEvent.click(cancelIn());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(deletes).toHaveLength(0);
    expect(opener).toHaveFocus();
    expect(await rowOf('Mária Kováčová')).toBeInTheDocument();
  });

  it('PRV-004 AC1: Escape closes the dialog without a request', async () => {
    const { deletes } = fakeServer();
    renderScreen();
    const opener = await deleteButtonOf('Peter Novák');
    fireEvent.click(opener);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(deletes).toHaveLength(0);
    expect(opener).toHaveFocus();
  });

  it('PRV-004 AC1: Tab stays inside the dialog', async () => {
    fakeServer();
    renderScreen();
    fireEvent.click(await deleteButtonOf('Mária Kováčová'));
    const items = within(dialogEl()).getAllByRole('button');
    const first = items[0];
    const last = items[items.length - 1];
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
  });

  it('PRV-004 AC1: confirm calls the route with a request id and the record\'s version, then refreshes the list', async () => {
    const { deletes, lists } = fakeServer();
    renderScreen();
    fireEvent.click(await deleteButtonOf('Mária Kováčová'));
    const before = lists.count;
    fireEvent.click(confirmIn());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(deletes).toHaveLength(1);
    expect(deletes[0].path).toBe('/api/admin/players/p1/delete');
    expect(deletes[0].requestId).toMatch(/\S+/);
    expect(deletes[0].body).toEqual({ version: V1 });
    await waitFor(() => expect(lists.count).toBeGreaterThan(before));
    await waitFor(() => expect(screen.queryByText('Mária Kováčová')).toBeNull());
    const notice = screen.getByText('Údaje hráča sú vymazané. Záznam sa vymazal celý.');
    expect(notice).toHaveFocus();
    expect(notice).not.toHaveTextContent('Mária');
  });

  it('PRV-004 AC1: an anonymised record says the player is shown as the anonymous placeholder', async () => {
    fakeServer({
      deleteAnswers: [
        (db, id) => {
          const target = db.find((p) => p.id === id)!;
          target.name = 'Anonymný hráč';
          target.updatedAt = V2;
          return reply(200, { mode: 'anonymised', anonymisedAuditEntries: 2 });
        },
      ],
    });
    renderScreen();
    fireEvent.click(await deleteButtonOf('Mária Kováčová'));
    fireEvent.click(confirmIn());
    expect(await screen.findByText('Údaje hráča sú vymazané. Vo výsledkoch sa zobrazuje ako Anonymný hráč.')).toBeInTheDocument();
    expect(await rowOf('Anonymný hráč')).toBeInTheDocument();
    expect(screen.queryByText('Mária Kováčová')).toBeNull();
  });

  it('PRV-004 AC1: a stale version shows its message, refreshes the list and keeps the dialog on the fresh record', async () => {
    const server = fakeServer();
    renderScreen();
    fireEvent.click(await deleteButtonOf('Mária Kováčová'));
    // Another admin edits the record after this list was read: the server now has a newer version.
    server.db[0].updatedAt = V2;
    const before = server.lists.count;
    fireEvent.click(confirmIn());
    expect(await within(dialogEl()).findByRole('alert')).toHaveTextContent(
      'Údaje hráča neboli vymazané. Záznam hráča sa medzitým zmenil. Zoznam sa obnovil; skontrolujte hráča a potvrďte vymazanie znova.',
    );
    expect(server.deletes[0].body).toEqual({ version: V1 });
    await waitFor(() => expect(server.lists.count).toBeGreaterThan(before));
    expect(cancelIn()).toHaveFocus();
    // A second confirm sends the version the refreshed list holds.
    await waitFor(() => expect(confirmIn()).toBeEnabled());
    fireEvent.click(confirmIn());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.deletes[1].body).toEqual({ version: V2 });
    expect(server.deletes[1].requestId).not.toBe(server.deletes[0].requestId);
  });

  it('PRV-004 AC1: not found closes the dialog, says the player is gone and refreshes the list', async () => {
    const { lists } = fakeServer({ deleteAnswers: [() => reply(404, { code: 'NOT_FOUND' })] });
    renderScreen();
    fireEvent.click(await deleteButtonOf('Peter Novák'));
    const before = lists.count;
    fireEvent.click(confirmIn());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('Hráč sa v turnaji nenašiel; jeho údaje už mohli byť vymazané. Zoznam sa obnovuje.')).toHaveFocus();
    await waitFor(() => expect(lists.count).toBeGreaterThan(before));
  });

  it('PRV-004 AC1: a validation error and a server error each show their own message and keep the dialog open', async () => {
    fakeServer({ deleteAnswers: [() => reply(400, { code: 'VALIDATION_ERROR', field: 'version' }), () => reply(500, { code: 'INTERNAL_ERROR' })] });
    renderScreen();
    fireEvent.click(await deleteButtonOf('Peter Novák'));
    fireEvent.click(confirmIn());
    expect(await within(dialogEl()).findByRole('alert')).toHaveTextContent('Údaje hráča neboli vymazané. Server požiadavku neprijal. Obnovte stránku a skúste to znova.');
    await waitFor(() => expect(confirmIn()).toBeEnabled());
    fireEvent.click(confirmIn());
    await waitFor(() => expect(within(dialogEl()).getByRole('alert')).toHaveTextContent('Údaje hráča neboli vymazané. Nastala chyba servera. Nič sa nezmenilo; skúste to znova.'));
  });

  it('PRV-004 AC1: any other code reads the shared error text for that code', async () => {
    fakeServer({ deleteAnswers: [() => reply(403, { code: 'FORBIDDEN' })] });
    renderScreen();
    fireEvent.click(await deleteButtonOf('Peter Novák'));
    fireEvent.click(confirmIn());
    expect(await within(dialogEl()).findByRole('alert')).toHaveTextContent('Údaje hráča neboli vymazané. Na túto akciu nemáte oprávnenie.');
  });

  it('PRV-004 AC1: a lost answer does not say nothing changed, and the delete sent again keeps its request id', async () => {
    const { deletes } = fakeServer({
      deleteAnswers: [
        () => {
          throw new TypeError('network down');
        },
      ],
    });
    renderScreen();
    fireEvent.click(await deleteButtonOf('Peter Novák'));
    fireEvent.click(confirmIn());
    const alert = await within(dialogEl()).findByRole('alert');
    expect(alert).toHaveTextContent('Nie je isté, či sa údaje vymazali');
    expect(alert).not.toHaveTextContent('Nič sa nezmenilo');
    await waitFor(() => expect(confirmIn()).toBeEnabled());
    fireEvent.click(confirmIn());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(deletes).toHaveLength(2);
    expect(deletes[1].requestId).toBe(deletes[0].requestId);
  });

  it('PRV-004 AC1: while the request runs, Escape does nothing and the buttons are off', async () => {
    let release: (r: Response) => void = () => undefined;
    fakeServer({ deleteAnswers: [() => new Promise<Response>((resolve) => (release = resolve))] });
    renderScreen();
    fireEvent.click(await deleteButtonOf('Peter Novák'));
    fireEvent.click(confirmIn());
    await waitFor(() => expect(within(dialogEl()).getByRole('button', { name: 'Vymazáva sa…' })).toBeDisabled());
    expect(cancelIn()).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    release(reply(200, { mode: 'removed', anonymisedAuditEntries: 0 }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
