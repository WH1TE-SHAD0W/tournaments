// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { RegistrationPanel } from '../RegistrationPanel';
import { registrationKeyKey } from '../registration-api';
import { fetchSetup, setupKey, type SetupRecord } from '../setup-api';

// Synthetic values only. The fake answers like the real server: a window flag, a version that moves with every opening (a new
// code) and every close, one key per opening, the first answer replayed for a request id it has seen, and the public check
// that says whether a key still opens the window. Keys are made-up and say so.

interface FakeState {
  name: string;
  open: boolean;
  version: string;
  keys: number;
  currentKey: string | null;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function view(state: FakeState) {
  return { id: 't1', name: state.name, venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet: true, settings: {}, registrationOpen: state.open, version: state.version };
}

interface FakeOptions {
  /** Every PATCH is refused with this status (no change made). */
  refuse?: { status: number; code: string };
  /** The public check answers with this status instead of the window's state. */
  checkStatus?: number;
}

function fakeServer(state: FakeState, options: FakeOptions = {}) {
  const patches: Array<{ requestId: string; body: Record<string, unknown> }> = [];
  const checks: string[] = [];
  const replies = new Map<string, Response>();
  let lose = false;
  let refuse: { status: number; code: string } | null = null;
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    if (url.pathname === '/api/register') {
      const t = url.searchParams.get('t') ?? '';
      checks.push(t);
      if (options.checkStatus) return json(options.checkStatus, { code: 'INTERNAL_ERROR' });
      return json(200, { open: state.open, valid: state.open && t === state.currentKey, fields: { phone: false, email: false } });
    }
    if (url.pathname !== '/api/admin/tournament') return json(404, { code: 'NOT_FOUND' });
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
    } else if (body.registrationAction === 'open') {
      // Opening while open is a renew: a new code, the old one stops, the version moves (as on the server).
      state.keys += 1;
      state.currentKey = `test-key-${state.keys}`;
      state.open = true;
      state.version = `v${state.keys + 1}`;
      reply = json(200, { ...view(state), registrationKey: state.currentKey });
    } else {
      state.open = false;
      state.currentKey = null;
      state.version = `c${state.version}`;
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
    checks,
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

/** `seed` is the key this tab holds in memory (by default the one the window has); a check tests it against the server state. */
function renderPanel(state: FakeState, seed: string | null = state.open ? state.currentKey : null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (seed) client.setQueryData(registrationKeyKey, seed);
  render(
    <QueryClientProvider client={client}>
      <PanelHarness />
    </QueryClientProvider>,
  );
  return client;
}

const button = (name: RegExp | string) => screen.getByRole('button', { name });
const queryButton = (name: RegExp | string) => screen.queryByRole('button', { name });
/** The address as the screen prints it (the print sheet holds a copy, hidden from the accessibility tree). */
const findAddress = (text: string) => waitFor(() => expect(document.querySelector('.registration-address')?.textContent).toBe(text));
const notice = () => document.querySelector('.admin-notice') as HTMLElement | null;
const qrImage = () => screen.queryAllByRole('img', { name: /QR kód na registráciu/ });

const openState = (): FakeState => ({ name: 'Rally — Slovenský pohár', open: true, version: 'v2', keys: 1, currentKey: 'test-key-1' });
const closedState = (): FakeState => ({ name: 'Rally — Slovenský pohár', open: false, version: 'v1', keys: 0, currentKey: null });

describe('REG-001: the registration window panel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('REG-001 AC1: closed, the panel says so and offers the button that opens it, with no code shown', async () => {
    fakeServer(closedState());
    renderPanel(closedState());
    expect(await screen.findByText(/Registrácia je zatvorená/)).toBeTruthy();
    expect(qrImage()).toHaveLength(0);
    expect(button(/^Otvoriť registráciu$/)).toBeTruthy();
  });

  it('REG-001 AC1: opening sends one request with a new random key, shows the QR and the full address, and keeps the key out of storage and the setup record', async () => {
    const state = closedState();
    const { patches } = fakeServer(state);
    const client = renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    await findAddress(`${window.location.origin}/t/t1/register?t=test-key-1`);
    expect(patches).toHaveLength(1);
    expect(patches[0].body).toEqual({ registrationAction: 'open', expectedVersion: 'v1' });
    expect(patches[0].requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(qrImage().length).toBeGreaterThan(0);
    expect(client.getQueryData(registrationKeyKey)).toBe('test-key-1');
    expect(JSON.stringify(client.getQueryData(setupKey))).not.toContain('test-key-1');
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
    expect(window.location.href).not.toContain('test-key-1');
  });

  it('ADM-002 AC2: an open answered as still in progress keeps the attempt: the retry sends the same request id and then opens', async () => {
    const state = closedState();
    const { patches, refuseNext } = fakeServer(state);
    renderPanel(state);
    refuseNext(409, 'REQUEST_IN_PROGRESS');
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Skúsiť znova/ }));
    await findAddress(`${window.location.origin}/t/t1/register?t=test-key-1`);
    expect(patches).toHaveLength(2);
    expect(patches[1].requestId).toBe(patches[0].requestId);
    expect(qrImage().length).toBeGreaterThan(0);
  });

  it('PLT-001 AC2: a gateway answer from 520 up keeps the attempt the same way: the retry sends the same request id and then opens', async () => {
    const state = closedState();
    const { patches, refuseNext } = fakeServer(state);
    renderPanel(state);
    refuseNext(521, 'INTERNAL_ERROR');
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Skúsiť znova/ }));
    await findAddress(`${window.location.origin}/t/t1/register?t=test-key-1`);
    expect(patches).toHaveLength(2);
    expect(patches[1].requestId).toBe(patches[0].requestId);
    expect(state.keys).toBe(1);
  });

  it("REG-001 AC1: the address is this site's origin with /t/<tournament>/register?t=<key>", async () => {
    const state = closedState();
    fakeServer(state);
    renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    await findAddress(`${window.location.origin}/t/t1/register?t=test-key-1`);
  });

  it('REG-001 AC1: on localhost the screen says next to the QR that phones cannot open this address', async () => {
    fakeServer(openState());
    renderPanel(openState());
    expect(await screen.findByText(/Telefóny túto adresu z localhostu neotvoria/)).toBeTruthy();
  });

  it('REG-001 AC3: closing asks first, names the consequence, and sends the close only after the confirmation', async () => {
    const state = openState();
    const { patches } = fakeServer(state);
    renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Zavrieť registráciu$/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Zavrieť registráciu?' });
    expect(within(dialog).getByText(/prestane prijímať prihlášky/)).toBeTruthy();
    expect(patches).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: /Áno, zavrieť registráciu/ }));
    expect(await screen.findByText(/Registrácia je zatvorená\. Kód prestal fungovať\./)).toBeTruthy();
    expect(patches[0].body).toEqual({ registrationAction: 'close', expectedVersion: 'v2' });
    expect(qrImage()).toHaveLength(0);
  });

  it('REG-001 AC4: a new code asks first, the old code stops at once, and the new one replaces the shown one', async () => {
    const state = openState();
    const { patches } = fakeServer(state);
    const client = renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Vytvoriť nový kód$/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Vytvoriť nový kód?' });
    expect(within(dialog).getByText(/Starý kód prestane fungovať hneď/)).toBeTruthy();
    expect(patches).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: /Áno, vytvoriť nový kód/ }));
    await findAddress(`${window.location.origin}/t/t1/register?t=test-key-2`);
    expect(patches[0].body).toEqual({ registrationAction: 'open', expectedVersion: 'v2' });
    expect(client.getQueryData(registrationKeyKey)).toBe('test-key-2');
    expect(document.body.textContent).not.toContain('test-key-1');
  });

  it("REG-001 AC4: open without this tab's key says the last code still works, and offers a new code and a close", async () => {
    const state = openState();
    state.currentKey = 'test-key-1';
    fakeServer(state);
    // Mounted without the key: a reload (the key is not in the cache).
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <PanelHarness />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Registrácia je otvorená. Tento kód sa tu už nedá zobraziť znova; naposledy vytvorený kód funguje ďalej.')).toBeTruthy();
    expect(qrImage()).toHaveLength(0);
    expect(button(/^Vytvoriť nový kód$/)).toBeTruthy();
    expect(button(/^Zavrieť registráciu$/)).toBeTruthy();
  });

  it('REG-001 AC3: when the window is closed while this screen shows a code, the code is dropped and the closed text shows', async () => {
    const state = openState();
    fakeServer(state);
    const client = renderPanel(state);
    await waitFor(() => expect(qrImage().length).toBeGreaterThan(0));
    // Another admin closes it: the page's record and the server say so.
    state.open = false;
    state.currentKey = null;
    state.version = 'c2';
    await client.invalidateQueries({ queryKey: setupKey });
    await waitFor(() => expect(client.getQueryData(registrationKeyKey)).toBeNull());
    expect(qrImage()).toHaveLength(0);
  });

  it('REG-001 AC1: a lost answer shows only the retry, which sends the same request again: the key is replayed, never made twice', async () => {
    const state = closedState();
    const server = fakeServer(state);
    const { patches } = server;
    renderPanel(state);
    server.loseNextAnswer();
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    expect(await screen.findByText(/Spojenie zlyhalo a nevieme, či sa zmena uložila/)).toBeTruthy();
    expect(qrImage()).toHaveLength(0);
    expect(queryButton(/^Otvoriť registráciu$/)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /^Skúsiť znova$/ }));
    await findAddress(`${window.location.origin}/t/t1/register?t=test-key-1`);
    expect(patches).toHaveLength(2);
    expect(patches[1].requestId).toBe(patches[0].requestId);
    expect(patches[1].body).toEqual(patches[0].body);
    expect(state.keys).toBe(1);
  });

  it('REG-001 AC3: a lost close shows only the retry; the retry closes once and no second press reopens the window', async () => {
    const state = openState();
    const server = fakeServer(state);
    const { patches } = server;
    renderPanel(state);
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
    expect(await screen.findByText(/Registrácia je zatvorená\. Kód prestal fungovať\./)).toBeTruthy();
    expect(patches.map((p) => p.body.registrationAction)).toEqual(['close', 'close']);
    expect(patches[1].requestId).toBe(patches[0].requestId);
    expect(state.open).toBe(false);
    expect(state.keys).toBe(1);
    expect(button(/^Otvoriť registráciu$/)).toBeTruthy();
  });

  it('REG-001 AC4: a lost renew shows only the retry; the retry makes exactly one new code, and the old code is gone', async () => {
    const state = openState();
    const server = fakeServer(state);
    const { patches } = server;
    renderPanel(state);
    server.loseNextAnswer();
    fireEvent.click(await screen.findByRole('button', { name: /^Vytvoriť nový kód$/ }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Vytvoriť nový kód?' })).getByRole('button', { name: /Áno, vytvoriť nový kód/ }));
    expect(await screen.findByRole('button', { name: /^Skúsiť znova$/ })).toBeTruthy();
    expect(qrImage()).toHaveLength(0);
    expect(queryButton(/^Zavrieť registráciu$/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Skúsiť znova$/ }));
    await findAddress(`${window.location.origin}/t/t1/register?t=test-key-2`);
    expect(patches).toHaveLength(2);
    expect(patches[1].requestId).toBe(patches[0].requestId);
    expect(state.keys).toBe(2);
  });

  it('REG-001 AC1: a refused change (another admin changed the tournament) says so, keeps nothing, and makes no key', async () => {
    const state = closedState();
    fakeServer(state, { refuse: { status: 409, code: 'STALE_VERSION' } });
    const client = renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    expect(await screen.findByText(/Údaje medzitým zmenil iný správca\. Nič sa neuložilo/)).toBeTruthy();
    expect(notice()).toHaveAttribute('role', 'alert');
    expect(client.getQueryData(registrationKeyKey)).toBeUndefined();
  });

  it('REG-001 AC1: a server refusal with an error code shows its Slovak text, and the session ending shows the sign-in text', async () => {
    const state = closedState();
    fakeServer(state, { refuse: { status: 500, code: 'INTERNAL_ERROR' } });
    renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    await waitFor(() => expect(notice()?.textContent).toBeTruthy());
    expect(notice()?.textContent).not.toMatch(/INTERNAL_ERROR/);
    cleanup();
    vi.unstubAllGlobals();
    fakeServer(closedState(), { refuse: { status: 401, code: 'UNAUTHORIZED' } });
    renderPanel(closedState());
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    expect(await screen.findByText('Relácia skončila. Prihláste sa znova.')).toBeTruthy();
  });

  it('REG-001 AC1: copy shows the success text, and when the clipboard is missing it says so and leaves the address to be selected by hand', async () => {
    const state = openState();
    fakeServer(state);
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Kopírovať adresu$/ }));
    expect(await screen.findByText('Adresa je skopírovaná.')).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/t/t1/register?t=test-key-1`);
    cleanup();
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Kopírovať adresu$/ }));
    expect(await screen.findByText(/Adresu sa nepodarilo skopírovať/)).toBeTruthy();
  });

  it('REG-001 AC1: print opens the browser print; the sheet is a portal on the body with only the name, the code, the address and one instruction', async () => {
    const state = openState();
    fakeServer(state);
    const print = vi.fn();
    vi.stubGlobal('print', print);
    renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Vytlačiť$/ }));
    expect(print).toHaveBeenCalledTimes(1);
    const portal = document.querySelector('body > .registration-print-portal') as HTMLElement;
    expect(portal).not.toBeNull();
    const sheet = portal.querySelector('.registration-print-sheet') as HTMLElement;
    expect(within(sheet).getByText('Rally — Slovenský pohár')).toBeTruthy();
    expect(within(sheet).getByText('Naskenujte QR kód telefónom a vyplňte prihlášku.')).toBeTruthy();
    expect(within(sheet).getByText(`${window.location.origin}/t/t1/register?t=test-key-1`)).toBeTruthy();
    expect(sheet.querySelector('button')).toBeNull();
  });

  it('REG-001 AC1: the large view is a dialog that covers the screen, closes with Escape, and gives the focus back to the button that opened it', async () => {
    fakeServer(openState());
    renderPanel(openState());
    const opener = await screen.findByRole('button', { name: /^Zobraziť na celú obrazovku$/ });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.className).toContain('registration-large');
    expect(within(dialog).getByRole('img', { name: /QR kód na registráciu/ })).toBeTruthy();
    expect(within(dialog).getByText(`${window.location.origin}/t/t1/register?t=test-key-1`)).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it('REG-001 AC1: the large view does not come back when the window is closed and opened again', async () => {
    const state = openState();
    fakeServer(state);
    renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Zobraziť na celú obrazovku$/ }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /^Zavrieť registráciu$/ }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Zavrieť registráciu?' })).getByRole('button', { name: /Áno, zavrieť registráciu/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    await screen.findByRole('button', { name: /^Zobraziť na celú obrazovku$/ });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('REG-001 AC3: the confirmation keeps the focus inside, starts on Cancel, and Escape closes it without a change', async () => {
    const state = openState();
    const { patches } = fakeServer(state);
    renderPanel(state);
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

  it('REG-001 AC3: the server check says a newer code exists: this code is dropped and the screen says so', async () => {
    const state = openState();
    fakeServer(state);
    renderPanel(state);
    await waitFor(() => expect(qrImage().length).toBeGreaterThan(0));
    // Another admin makes a new code: the version moves, the shown code no longer opens the window.
    state.keys = 2;
    state.currentKey = 'test-key-2';
    state.version = 'v3';
    // The check runs on mount and every 30 seconds: a remount with the old code in memory asks the server.
    cleanup();
    renderPanel(state, 'test-key-1');
    expect(await screen.findByText('Iný správca medzitým vytvoril nový kód. Tento kód už nefunguje.')).toBeTruthy();
    expect(qrImage()).toHaveLength(0);
  });

  it('REG-001 AC3: the server check says the window was closed: this code is dropped and the screen says so', async () => {
    const state = openState();
    fakeServer(state);
    renderPanel(state);
    await waitFor(() => expect(qrImage().length).toBeGreaterThan(0));
    cleanup();
    state.open = false;
    state.currentKey = null;
    state.version = 'c2';
    renderPanel(state, 'test-key-1');
    expect(await screen.findByText('Registráciu medzitým zatvoril iný správca. Tento kód už nefunguje.')).toBeTruthy();
    expect(qrImage()).toHaveLength(0);
  });

  it('REG-001 AC3: a failed check (the server is not answering) keeps the QR', async () => {
    const state = openState();
    const server = fakeServer(state, { checkStatus: 503 });
    renderPanel(state);
    await waitFor(() => expect(server.checks.length).toBeGreaterThan(0));
    expect(qrImage().length).toBeGreaterThan(0);
    expect(screen.queryByText(/Tento kód už nefunguje/)).toBeNull();
  });
});

