// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { RegistrationPanel } from '../RegistrationPanel';
import { fetchSetup, setupKey, type SetupRecord } from '../setup-api';

// Synthetic values only. The fake answers like the real server (#1226): a window flag and a version that moves with every
// change, opening an open window changes nothing, and the first answer is replayed for a request id it has seen. There is no
// key: the answer never carries one.

interface FakeState {
  name: string;
  open: boolean;
  version: string;
  changes: number;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function view(state: FakeState) {
  return { id: 't1', name: state.name, venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet: true, settings: {}, registrationOpen: state.open, version: state.version };
}

interface FakeOptions {
  /** Every PATCH is refused with this status (no change made). */
  refuse?: { status: number; code: string };
}

function fakeServer(state: FakeState, options: FakeOptions = {}) {
  const patches: Array<{ requestId: string; body: Record<string, unknown> }> = [];
  const others: string[] = [];
  const replies = new Map<string, Response>();
  let lose = false;
  let refuse: { status: number; code: string } | null = null;
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    if (url.pathname !== '/api/admin/tournament') {
      others.push(url.pathname + url.search);
      return json(404, { code: 'NOT_FOUND' });
    }
    if ((init?.method ?? 'GET').toUpperCase() === 'GET') return json(200, view(state));
    const requestId = new Headers(init?.headers).get('X-Request-ID') ?? '';
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    patches.push({ requestId, body });
    if (refuse) {
      // The next request is answered without being applied: the same request is still in progress.
      const answer = refuse;
      refuse = null;
      return json(answer.status, { code: answer.code });
    }
    const first = replies.get(requestId);
    if (first) return first.clone();
    let reply: Response;
    if (options.refuse) {
      reply = json(options.refuse.status, { code: options.refuse.code });
    } else if (body.expectedVersion !== state.version) {
      reply = json(409, { code: 'STALE_VERSION', current: view(state) });
    } else {
      const next = body.registrationAction === 'open';
      if (next !== state.open) {
        state.open = next;
        state.changes += 1;
        state.version = `v${state.changes + 1}`;
      }
      reply = json(200, view(state));
    }
    replies.set(requestId, reply.clone());
    if (lose) {
      // The answer is lost after the server acted: the state is applied, the reply never arrives.
      lose = false;
      throw new TypeError('Failed to fetch');
    }
    return reply;
  });
  vi.stubGlobal('fetch', mock);
  return {
    patches,
    others,
    loseNextAnswer: () => {
      lose = true;
    },
    refuseNext: (status: number, code: string) => {
      refuse = { status, code };
    },
  };
}

/** The panel on the page: the record comes from the setup query, which the fake answers, as it does on the setup screen. */
function PanelHarness() {
  const record = useQuery({ queryKey: setupKey, queryFn: fetchSetup, staleTime: 0 }).data;
  if (record === undefined) return null;
  return <RegistrationPanel record={record as SetupRecord} busy={false} onPendingChange={() => undefined} onSaved={() => undefined} />;
}

/** A fresh query cache each time: the same as a reload of the setup screen. */
function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PanelHarness />
    </QueryClientProvider>,
  );
  return client;
}

const button = (name: RegExp | string) => screen.getByRole('button', { name });
const queryButton = (name: RegExp | string) => screen.queryByRole('button', { name });
const ADDRESS = () => `${window.location.origin}/t/t1/register`;
/** The address as the screen prints it (the print sheet holds a copy, hidden from the accessibility tree). */
const findAddress = (text: string) => waitFor(() => expect(document.querySelector('.registration-address')?.textContent).toBe(text));
const notice = () => document.querySelector('.admin-notice') as HTMLElement | null;
const qrImage = () => screen.queryAllByRole('img', { name: /QR kód na registráciu/ });
/** The panel's own QR (not the large view's, not the print sheet's). */
const panelQr = () => document.querySelector('.admin-setup-registration .registration-qr') as HTMLElement | null;

const openState = (): FakeState => ({ name: 'Rally — Slovenský pohár', open: true, version: 'v2', changes: 1 });
const closedState = (): FakeState => ({ name: 'Rally — Slovenský pohár', open: false, version: 'v1', changes: 0 });

describe('REG-001: the registration window panel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('REG-001 AC1: the QR and address of /t/<id>/register are shown after a reload and while closed, marked inactive', async () => {
    fakeServer(closedState());
    renderPanel();
    expect(await screen.findByText(/Registrácia je zatvorená/)).toBeTruthy();
    await findAddress(ADDRESS());
    expect(screen.getByRole('img', { name: /neaktívny: registrácia je zatvorená/ })).toBeTruthy();
    expect(panelQr()?.className).toContain('registration-qr-inactive');
    expect(button(/^Kopírovať adresu$/)).toBeTruthy();
    expect(button(/^Vytlačiť$/)).toBeTruthy();
    expect(button(/^Zobraziť na celú obrazovku$/)).toBeTruthy();
    expect(button(/^Otvoriť registráciu$/)).toBeTruthy();
    expect(queryButton(/^Zavrieť registráciu$/)).toBeNull();
    expect(document.querySelector('body > .registration-print-portal')).not.toBeNull();
  });

  it('REG-001 AC1: open after a reload (a fresh cache), the same QR and address are shown, active, with the close button', async () => {
    fakeServer(openState());
    renderPanel();
    expect(await screen.findByText(/^Registrácia je otvorená/)).toBeTruthy();
    await findAddress(ADDRESS());
    expect(panelQr()?.className).not.toContain('registration-qr-inactive');
    expect(screen.queryByRole('img', { name: /neaktívny/ })).toBeNull();
    expect(button(/^Zavrieť registráciu$/)).toBeTruthy();
    expect(queryButton(/^Otvoriť registráciu$/)).toBeNull();
  });

  it('REG-001 AC2: the address has no ?t= key, and the panel asks no public key check', async () => {
    const state = closedState();
    const { others } = fakeServer(state);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    expect(await screen.findByText('Registrácia je otvorená. QR kód a adresa fungujú.')).toBeTruthy();
    await findAddress(ADDRESS());
    const address = document.querySelector('.registration-address')?.textContent ?? '';
    expect(new URL(address).search).toBe('');
    expect(document.body.innerHTML).not.toContain('?t=');
    expect(others).toEqual([]);
  });

  it('REG-001 AC1: opening sends one request, the QR turns active, and nothing lands in storage or the page URL', async () => {
    const state = closedState();
    const { patches } = fakeServer(state);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    expect(await screen.findByRole('button', { name: /^Zavrieť registráciu$/ })).toBeTruthy();
    expect(patches).toHaveLength(1);
    expect(patches[0].body).toEqual({ registrationAction: 'open', expectedVersion: 'v1' });
    expect(patches[0].requestId).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(panelQr()?.className).not.toContain('registration-qr-inactive'));
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
    expect(window.location.search).toBe('');
  });

  it('ADM-002 AC2: an open answered as still in progress keeps the attempt: the retry sends the same request id and then opens', async () => {
    const state = closedState();
    const { patches, refuseNext } = fakeServer(state);
    renderPanel();
    refuseNext(409, 'REQUEST_IN_PROGRESS');
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Skúsiť znova/ }));
    expect(await screen.findByRole('button', { name: /^Zavrieť registráciu$/ })).toBeTruthy();
    expect(patches).toHaveLength(2);
    expect(patches[1].requestId).toBe(patches[0].requestId);
    expect(state.open).toBe(true);
  });

  it('PLT-001 AC2: a gateway answer from 520 up keeps the attempt the same way: the retry sends the same request id and then opens', async () => {
    const state = closedState();
    const { patches, refuseNext } = fakeServer(state);
    renderPanel();
    refuseNext(521, 'INTERNAL_ERROR');
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Skúsiť znova/ }));
    expect(await screen.findByRole('button', { name: /^Zavrieť registráciu$/ })).toBeTruthy();
    expect(patches).toHaveLength(2);
    expect(patches[1].requestId).toBe(patches[0].requestId);
    expect(state.changes).toBe(1);
  });

  it('REG-001 AC1: on localhost the screen says next to the QR that phones cannot open this address', async () => {
    fakeServer(openState());
    renderPanel();
    expect(await screen.findByText(/Telefóny túto adresu z localhostu neotvoria/)).toBeTruthy();
  });

  it('REG-001 AC3: closing asks first, says new registrations stop at once and the QR stays, and sends the close only after the confirmation', async () => {
    const state = openState();
    const { patches } = fakeServer(state);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Zavrieť registráciu$/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Zavrieť registráciu?' });
    expect(within(dialog).getByText(/hneď prestane prijímať nové prihlášky/)).toBeTruthy();
    expect(within(dialog).getByText(/nič netreba tlačiť nanovo/)).toBeTruthy();
    expect(patches).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: /Áno, zavrieť registráciu/ }));
    expect(await screen.findByText('Registrácia je zatvorená. Nové prihlášky sa už neprijímajú.')).toBeTruthy();
    expect(patches[0].body).toEqual({ registrationAction: 'close', expectedVersion: 'v2' });
    // The same QR stays, now marked inactive.
    await waitFor(() => expect(panelQr()?.className).toContain('registration-qr-inactive'));
    await findAddress(ADDRESS());
    expect(button(/^Otvoriť registráciu$/)).toBeTruthy();
  });

  it('REG-001 AC4: reopening shows the same address', async () => {
    const state = openState();
    fakeServer(state);
    renderPanel();
    await findAddress(ADDRESS());
    fireEvent.click(await screen.findByRole('button', { name: /^Zavrieť registráciu$/ }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Zavrieť registráciu?' })).getByRole('button', { name: /Áno, zavrieť registráciu/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    expect(await screen.findByRole('button', { name: /^Zavrieť registráciu$/ })).toBeTruthy();
    await findAddress(ADDRESS());
    await waitFor(() => expect(panelQr()?.className).not.toContain('registration-qr-inactive'));
  });

  it('REG-001 AC3: when another admin closes the window, the same QR is shown inactive and the closed text shows', async () => {
    const state = openState();
    fakeServer(state);
    const client = renderPanel();
    await waitFor(() => expect(panelQr()?.className).not.toContain('registration-qr-inactive'));
    state.open = false;
    state.version = 'v3';
    await client.invalidateQueries({ queryKey: setupKey });
    await waitFor(() => expect(panelQr()?.className).toContain('registration-qr-inactive'));
    expect(screen.getByText(/^Registrácia je zatvorená/)).toBeTruthy();
    await findAddress(ADDRESS());
  });

  it('REG-001 AC1: a lost answer offers only the retry, which sends the same request again and opens once', async () => {
    const state = closedState();
    const server = fakeServer(state);
    const { patches } = server;
    renderPanel();
    server.loseNextAnswer();
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    expect(await screen.findByText(/Spojenie zlyhalo a nevieme, či sa zmena uložila/)).toBeTruthy();
    expect(queryButton(/^Otvoriť registráciu$/)).toBeNull();
    expect(queryButton(/^Zavrieť registráciu$/)).toBeNull();
    // The stable address stays on screen: nothing about it depends on the lost answer.
    await findAddress(ADDRESS());
    fireEvent.click(await screen.findByRole('button', { name: /^Skúsiť znova$/ }));
    expect(await screen.findByRole('button', { name: /^Zavrieť registráciu$/ })).toBeTruthy();
    expect(patches).toHaveLength(2);
    expect(patches[1].requestId).toBe(patches[0].requestId);
    expect(patches[1].body).toEqual(patches[0].body);
    expect(state.changes).toBe(1);
  });

  it('REG-001 AC3: a lost close shows only the retry; the retry closes once and no second press reopens the window', async () => {
    const state = openState();
    const server = fakeServer(state);
    const { patches } = server;
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Zavrieť registráciu$/ }));
    server.loseNextAnswer();
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Zavrieť registráciu?' })).getByRole('button', { name: /Áno, zavrieť registráciu/ }));
    // The close is applied, but its answer is lost.
    expect(await screen.findByRole('button', { name: /^Skúsiť znova$/ })).toBeTruthy();
    expect(queryButton(/^Otvoriť registráciu$/)).toBeNull();
    expect(queryButton(/^Zavrieť registráciu$/)).toBeNull();
    expect(state.open).toBe(false);
    // The retry is the same close; the server answers its first answer; the window stays closed.
    server.loseNextAnswer();
    fireEvent.click(screen.getByRole('button', { name: /^Skúsiť znova$/ }));
    expect(await screen.findByText('Registrácia je zatvorená. Nové prihlášky sa už neprijímajú.')).toBeTruthy();
    expect(patches.map((p) => p.body.registrationAction)).toEqual(['close', 'close']);
    expect(patches[1].requestId).toBe(patches[0].requestId);
    expect(state.open).toBe(false);
    expect(state.changes).toBe(2);
    expect(button(/^Otvoriť registráciu$/)).toBeTruthy();
  });

  it('REG-001 AC1: a refused change (another admin changed the tournament) says so and keeps nothing', async () => {
    const state = closedState();
    fakeServer(state, { refuse: { status: 409, code: 'STALE_VERSION' } });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    expect(await screen.findByText(/Údaje medzitým zmenil iný správca\. Nič sa neuložilo/)).toBeTruthy();
    expect(notice()).toHaveAttribute('role', 'alert');
    expect(state.open).toBe(false);
    expect(button(/^Otvoriť registráciu$/)).toBeTruthy();
  });

  it('REG-001 AC1: a server refusal with an error code shows its Slovak text, and the session ending shows the sign-in text', async () => {
    const state = closedState();
    fakeServer(state, { refuse: { status: 500, code: 'INTERNAL_ERROR' } });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    await waitFor(() => expect(notice()?.textContent).toBeTruthy());
    expect(notice()?.textContent).not.toMatch(/INTERNAL_ERROR/);
    cleanup();
    vi.unstubAllGlobals();
    fakeServer(closedState(), { refuse: { status: 401, code: 'UNAUTHORIZED' } });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    expect(await screen.findByText('Relácia skončila. Prihláste sa znova.')).toBeTruthy();
  });

  it('REG-001 AC1: copy shows the success text, and when the clipboard is missing it says so and leaves the address to be selected by hand', async () => {
    const state = openState();
    fakeServer(state);
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Kopírovať adresu$/ }));
    expect(await screen.findByText('Adresa je skopírovaná.')).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(ADDRESS());
    cleanup();
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Kopírovať adresu$/ }));
    expect(await screen.findByText(/Adresu sa nepodarilo skopírovať/)).toBeTruthy();
  });

  it('REG-001 AC1: print works while closed too; the sheet is a portal on the body with only the name, the code, the address and one instruction', async () => {
    const state = closedState();
    fakeServer(state);
    const print = vi.fn();
    vi.stubGlobal('print', print);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Vytlačiť$/ }));
    expect(print).toHaveBeenCalledTimes(1);
    const portal = document.querySelector('body > .registration-print-portal') as HTMLElement;
    expect(portal).not.toBeNull();
    const sheet = portal.querySelector('.registration-print-sheet') as HTMLElement;
    expect(within(sheet).getByText('Rally — Slovenský pohár')).toBeTruthy();
    expect(within(sheet).getByText('Naskenujte QR kód telefónom a vyplňte prihlášku.')).toBeTruthy();
    expect(within(sheet).getByText(ADDRESS())).toBeTruthy();
    expect(sheet.querySelector('button')).toBeNull();
    // The printed code is never the faded one: it may be printed before the window opens.
    expect(sheet.querySelector('.registration-qr-inactive')).toBeNull();
  });

  it('REG-001 AC1: the large view is a dialog that covers the screen, closes with Escape, and gives the focus back to the button that opened it', async () => {
    fakeServer(openState());
    renderPanel();
    const opener = await screen.findByRole('button', { name: /^Zobraziť na celú obrazovku$/ });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.className).toContain('registration-large');
    expect(within(dialog).getByRole('img', { name: /QR kód na registráciu/ })).toBeTruthy();
    expect(within(dialog).getByText(ADDRESS())).toBeTruthy();
    expect(within(dialog).getByText('Naskenujte QR kód telefónom a vyplňte prihlášku.')).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it('REG-001 AC1: while closed the large view shows the same QR marked inactive and says registration is closed', async () => {
    fakeServer(closedState());
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Zobraziť na celú obrazovku$/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('img', { name: /neaktívny/ }).className).toContain('registration-qr-inactive');
    expect(within(dialog).getByText('Registrácia je zatvorená.')).toBeTruthy();
    expect(within(dialog).getByText(ADDRESS())).toBeTruthy();
  });

  it('REG-001 AC3: the confirmation keeps the focus inside, starts on Cancel, and Escape closes it without a change', async () => {
    const state = openState();
    const { patches } = fakeServer(state);
    renderPanel();
    const opener = await screen.findByRole('button', { name: /^Zavrieť registráciu$/ });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Zavrieť registráciu?' });
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches).toHaveLength(0);
    expect(document.activeElement).toBe(opener);
  });

  it('REG-001 AC4: there is no "new code" action any more, open or closed', async () => {
    fakeServer(openState());
    renderPanel();
    await screen.findByRole('button', { name: /^Zavrieť registráciu$/ });
    expect(queryButton(/nový kód/)).toBeNull();
    expect(qrImage().length).toBeGreaterThan(0);
  });
});
