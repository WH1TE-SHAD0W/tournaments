// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router';
import { routeTree } from '@/routeTree.gen';
import '@/lib/i18n';

// BUF-002, BUF-004 to BUF-006 on the page, through the real route tree with the browser's `fetch` faked as the
// buffet routes answer. Synthetic names (docs/05-slovak.md) and a synthetic PIN.
const T = 't-bufet';
const PIN = '48203917';

interface Row { id: string; name: string; received: boolean; receivedAt: string | null; receivedTimes: string[] }
interface Call { method: string; path: string; search: string; body?: unknown; headers: Headers }

let signedIn = false;
let rows: Row[] = [];
/** Another volunteer undoes the latest serving just before this page's undo arrives. */
let undoRace = false;
const calls: Call[] = [];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let signOutFails = false;

beforeEach(() => {
  signedIn = false;
  signOutFails = false;
  calls.length = 0;
  undoRace = false;
  rows = [
    { id: '11111111-1111-4111-8111-111111111111', name: 'Čech Peter', received: false, receivedAt: null, receivedTimes: [] },
    {
      id: '22222222-2222-4222-8222-222222222222', name: 'Cyril Hudák', received: true, receivedAt: '2026-12-29T13:40:00.000Z',
      receivedTimes: ['2026-12-29T11:05:00.000Z', '2026-12-29T13:40:00.000Z'],
    },
    { id: '33333333-3333-4333-8333-333333333333', name: 'Ábel Tóth', received: false, receivedAt: null, receivedTimes: [] },
  ];
  try {
    localStorage.clear();
  } catch {
    // no storage
  }
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ method, path: url.pathname, search: url.search, body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: new Headers(init?.headers) });
    const p = url.pathname;
    if (p === `/api/public/tournaments/${T}`) return json({ id: T, name: 'Vianočný pohár', venue: 'Bratislava', date: '2026-12-29' });
    if (p === `/api/buffet/t/${T}/session`) return signedIn ? json({ tournament: T, name: 'Zuzana Balážová' }) : json({ code: 'UNAUTHORIZED' }, 401);
    if (p === `/api/buffet/t/${T}/signin`) {
      const body = JSON.parse(String(init?.body)) as { pin: string };
      if (body.pin !== PIN) return json({ code: 'UNAUTHORIZED' }, 401);
      signedIn = true;
      return json({ success: true });
    }
    if (p === `/api/buffet/t/${T}/signout`) {
      if (signOutFails) return json({ code: 'INTERNAL_ERROR' }, 500);
      signedIn = false;
      return json({ success: true });
    }
    if (!signedIn) return json({ code: 'UNAUTHORIZED' }, 401);
    if (p === `/api/buffet/t/${T}/players`) {
      const q = (url.searchParams.get('q') ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      return json({ players: rows.filter((r) => r.name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().includes(q)) });
    }
    const m = /^\/api\/buffet\/t\/[^/]+\/players\/([^/]+)$/.exec(p);
    if (m) {
      const row = rows.find((r) => r.id === m[1]);
      if (!row) return json({ code: 'NOT_FOUND' }, 404);
      if (method === 'GET') return json({ player: row });
      const settle = (times: string[]) => Object.assign(row, { received: times.length > 0, receivedAt: times.at(-1) ?? null, receivedTimes: times });
      if (method === 'POST') {
        // BUF-005 AC2: every confirm adds a serving 30 minutes after the last one (a fixed, synthetic clock).
        const next = new Date(Date.parse(row.receivedAt ?? '2026-12-29T11:00:00.000Z') + 30 * 60_000).toISOString();
        settle([...row.receivedTimes, next]);
        return json({ player: row });
      }
      if (method === 'DELETE') {
        if (!row.received) return json({ code: 'NOT_FOUND' }, 404);
        if (undoRace) {
          settle(row.receivedTimes.slice(0, -1));
          return json({ code: 'NOT_FOUND' }, 404);
        }
        settle(row.receivedTimes.slice(0, -1));
        return json({ player: row });
      }
    }
    return json({ code: 'NOT_FOUND' }, 404);
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function renderPage() {
  const path = `/t/${T}/buffet`;
  window.history.replaceState(null, '', path);
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
}

const playerRequests = () => calls.filter((c) => c.path.includes('/players'));

async function signInAs(name = 'Zuzana Balážová') {
  renderPage();
  await screen.findByRole('heading', { level: 1, name: 'Prihlásenie do bufetu' });
  fireEvent.change(screen.getByLabelText('PIN BUFETU'), { target: { value: PIN } });
  fireEvent.change(screen.getByLabelText('TVOJE MENO'), { target: { value: `  ${name}  ` } });
  fireEvent.click(screen.getByRole('button', { name: /Prihlásiť sa/ }));
  await screen.findByRole('heading', { level: 1, name: 'Hráči a jedlo' });
}

describe('BUF-004 and BUF-002 on the buffet page', () => {
  it('BUF-004 AC4: without a buffet session the page shows the PIN screen and reads no player', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Prihlásenie do bufetu' })).toBeTruthy();
    expect(playerRequests()).toEqual([]);
  });

  it('BUF-002 AC1, AC4: sign-in sends the PIN and the trimmed name with the device id; the session keeps the name, the browser stores none', async () => {
    await signInAs();
    const signin = calls.find((c) => c.path.endsWith('/signin'))!;
    expect(signin.body).toEqual({ pin: PIN, name: 'Zuzana Balážová' });
    expect(signin.headers.get('x-device-id')).toBeTruthy();
    expect(JSON.stringify({ ...localStorage })).not.toContain('Zuzana');
    expect(screen.getByText('Prihlásený: Zuzana Balážová')).toBeTruthy();
  });

  it('DSH-012 AC8: a buffet sign-in leaves this tournament\'s PIN-session note (the role only), so the public header hides the register button', async () => {
    await signInAs();
    expect(localStorage.getItem(`rally_pin_session:${T}`)).toBe('buffet');
    expect(JSON.stringify({ ...localStorage })).not.toContain(PIN);
  });

  it.each([['the table\'s own button', 'Odhlásiť sa'], ['the header\'s entry', 'Odhlásiť sa (bufet)']])(
    'DSH-015 AC4, AC7: %s signs out, shows the PIN screen and drops the note',
    async (_what, label) => {
      await signInAs();
      fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!);
      await screen.findByRole('heading', { level: 1, name: 'Prihlásenie do bufetu' });
      expect(localStorage.getItem(`rally_pin_session:${T}`)).toBeNull();
      expect(screen.queryByRole('table')).toBeNull();
      expect(screen.queryByText(/skončilo/)).toBeNull();
    },
  );

  it.each(['Odhlásiť sa', 'Odhlásiť sa (bufet)'])('DSH-015 AC5: a failed sign-out ("%s") says so and keeps the table and the note', async (label) => {
    await signInAs();
    signOutFails = true;
    fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!);
    expect((await screen.findByRole('alert')).textContent).toBe('Odhlásenie sa nepodarilo. Skúste to znova.');
    expect(screen.getByRole('heading', { level: 1, name: 'Hráči a jedlo' })).toBeTruthy();
    expect(localStorage.getItem(`rally_pin_session:${T}`)).toBe('buffet');
  });

  it('BUF-002 AC1, AC3: a wrong PIN says so and keeps the PIN screen; a short PIN or an empty name is not sent', async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Prihlásenie do bufetu' });
    fireEvent.change(screen.getByLabelText('PIN BUFETU'), { target: { value: '123' } });
    fireEvent.change(screen.getByLabelText('TVOJE MENO'), { target: { value: 'Zuzana' } });
    fireEvent.click(screen.getByRole('button', { name: /Prihlásiť sa/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('PIN musí mať 4 až 8 číslic.');
    fireEvent.change(screen.getByLabelText('PIN BUFETU'), { target: { value: '11112222' } });
    fireEvent.change(screen.getByLabelText('TVOJE MENO'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /Prihlásiť sa/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Zadaj svoje meno (1 až 60 znakov).');
    expect(calls.filter((c) => c.path.endsWith('/signin'))).toEqual([]);
    fireEvent.change(screen.getByLabelText('TVOJE MENO'), { target: { value: 'Zuzana' } });
    fireEvent.click(screen.getByRole('button', { name: /Prihlásiť sa/ }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('PIN nesúhlasí. Skontroluj zadaný PIN.'));
  });

  it('BUF-004 AC1, AC2: the table shows each player\'s full name and all serving times only, in Slovak order', async () => {
    await signInAs();
    const table = await screen.findByRole('table', { name: 'Zoznam hráčov a časy, keď dostali jedlo' });
    const names = within(table).getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['Ábel Tóth', 'Cyril Hudák', 'Čech Peter']);
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Hráč', 'Jedlo']);
    // Both of Cyril's servings, oldest first, as hh:mm.
    expect(within(table).getByText(/Dostal o/).textContent).toMatch(/Dostal o \d{2}:\d{2}, \d{2}:\d{2}$/);
    const [first, second] = /(\d{2}:\d{2}), (\d{2}:\d{2})/.exec(within(table).getByText(/Dostal o/).textContent!)!.slice(1);
    expect(first! < second!).toBe(true);
    expect(within(table).getAllByText('Nedostal')).toHaveLength(2);
  });

  it('BUF-004 AC3: typing searches the server, which ignores diacritics ("stefan" style: "cech" finds "Čech")', async () => {
    await signInAs();
    await screen.findByRole('table');
    fireEvent.change(screen.getByLabelText('Hľadať hráča'), { target: { value: 'cech' } });
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/players') && c.search === '?q=cech')).toBe(true));
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Čech Peter']));
    fireEvent.change(screen.getByLabelText('Hľadať hráča'), { target: { value: 'xyz' } });
    expect(await screen.findByText('Žiadny hráč sa nenašiel.')).toBeTruthy();
  });
});

describe('BUF-005 and BUF-006: the popup confirms another serving and undoes the latest with a second tap', () => {
  it('BUF-005 AC1, AC2: a row opens the popup with the name and one Confirm; Confirm records a serving', async () => {
    await signInAs();
    fireEvent.click(await screen.findByRole('button', { name: 'Otvoriť: Ábel Tóth' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ábel Tóth' });
    await within(dialog).findByText('Jedlo ešte nedostal.');
    fireEvent.click(within(dialog).getByRole('button', { name: /Potvrdiť jedlo/ }));
    expect((await within(dialog).findByRole('status')).textContent).toMatch(/Jedlo je potvrdené o \d{2}:\d{2}\./);
    const post = calls.find((c) => c.method === 'POST' && c.path.includes('/players/'))!;
    expect(post.headers.get('x-request-id')).toBeTruthy();
    expect(await within(dialog).findByText(/^Jedlo dostal o \d{2}:\d{2}\.$/)).toBeTruthy();
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByText(/Dostal o/)).toHaveLength(2));
  });

  it('BUF-005 AC1, AC3: a player who already had food shows every time and still a Confirm, which adds another serving', async () => {
    await signInAs();
    fireEvent.click(await screen.findByRole('button', { name: 'Otvoriť: Cyril Hudák' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cyril Hudák' });
    expect((await within(dialog).findByText(/Jedlo dostal o/)).textContent).toMatch(/^Jedlo dostal o \d{2}:\d{2}, \d{2}:\d{2}\.$/);
    fireEvent.click(within(dialog).getByRole('button', { name: /Potvrdiť ďalšie jedlo/ }));
    await within(dialog).findByText(/^Jedlo dostal o \d{2}:\d{2}, \d{2}:\d{2}, \d{2}:\d{2}\.$/);
    expect(calls.filter((c) => c.method === 'POST' && c.path.includes('/players/'))).toHaveLength(1);
    await waitFor(() => expect(within(screen.getByRole('table')).getByText(/Dostal o/).textContent).toMatch(/(\d{2}:\d{2}, ){2}\d{2}:\d{2}$/));
  });

  it('BUF-006 AC1, AC2: Undo asks "are you sure" first and sends nothing until the second tap; then only the latest serving goes', async () => {
    await signInAs();
    fireEvent.click(await screen.findByRole('button', { name: 'Otvoriť: Cyril Hudák' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cyril Hudák' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Zrušiť posledné potvrdenie' }));
    expect(within(dialog).getByText(/^Naozaj zrušiť posledné potvrdenie jedla o \d{2}:\d{2}\?$/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /Potvrdiť/ })).toBeNull();
    expect(calls.filter((c) => c.method === 'DELETE')).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Áno, zrušiť' }));
    expect((await within(dialog).findByRole('status')).textContent).toBe('Posledné potvrdenie je zrušené.');
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
    // One serving is left: still received, with one time.
    expect(await within(dialog).findByText(/^Jedlo dostal o \d{2}:\d{2}\.$/)).toBeTruthy();
    // Undoing the last one: "not received" again, and Confirm reads as the first serving.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť posledné potvrdenie' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Áno, zrušiť' }));
    expect(await within(dialog).findByText('Jedlo ešte nedostal.')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Zrušiť posledné potvrdenie' })).toBeNull();
    expect(await within(dialog).findByRole('button', { name: /Potvrdiť jedlo/ })).toBeTruthy();
  });

  it('BUF-006 AC3: an undo that finds nothing left (another volunteer was first) says so and shows the player as now', async () => {
    rows[1]!.receivedTimes = [rows[1]!.receivedAt!];
    await signInAs();
    fireEvent.click(await screen.findByRole('button', { name: 'Otvoriť: Cyril Hudák' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cyril Hudák' });
    undoRace = true;
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Zrušiť posledné potvrdenie' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Áno, zrušiť' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Potvrdenie už medzitým zrušil niekto iný. Skontroluj časy hráča.');
    expect(await within(dialog).findByText('Jedlo ešte nedostal.')).toBeTruthy();
  });

  it('BUF-002 AC2: a session that ends (the PIN changed) sends the page back to the PIN screen and says so', async () => {
    await signInAs();
    await screen.findByRole('table');
    signedIn = false;
    fireEvent.click(screen.getByRole('button', { name: 'Otvoriť: Ábel Tóth' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Prihlásenie do bufetu' })).toBeTruthy();
    expect(screen.getByText('Prihlásenie do bufetu skončilo. Prihlás sa znova.')).toBeTruthy();
  });
});

describe('BUF-005 AC1: the popup keeps the keyboard focus', () => {
  it('BUF-005 AC1: after Confirm the focus stays in the popup, and closing it returns the focus to the row', async () => {
    await signInAs();
    const row = await screen.findByRole('button', { name: 'Otvoriť: Ábel Tóth' });
    row.focus();
    fireEvent.click(row);
    const dialog = await screen.findByRole('dialog', { name: 'Ábel Tóth' });
    fireEvent.click(await within(dialog).findByRole('button', { name: /Potvrdiť jedlo/ }));
    await within(dialog).findByRole('button', { name: 'Zrušiť posledné potvrdenie' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement?.textContent).toBe('Ábel Tóth');
  });
});

describe('BUF-009 AC3 on the page: no camera shows the search instead', () => {
  it('BUF-009 AC3: "Skenovať QR" without a camera says so and puts the focus on the search', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
    await signInAs();
    fireEvent.click(await screen.findByRole('button', { name: /Skenovať QR/ }));
    expect(await screen.findByText('Kamera nie je dostupná alebo prístup k nej nie je povolený. Hľadaj hráča podľa mena.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Hľadať hráča')));
  });
});
