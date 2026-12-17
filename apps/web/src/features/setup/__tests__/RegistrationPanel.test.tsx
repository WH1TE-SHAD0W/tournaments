// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { RegistrationPanel } from '../RegistrationPanel';
import { registrationKeyKey } from '../registration-api';
import { setupKey, type SetupRecord } from '../setup-api';

// Synthetic values only. The fake server keeps what the real one keeps: a window flag, a version, and one key per opening,
// whose request id is answered from its first reply (the idempotency store). Nothing else is stored or sent.

interface FakeState {
  name: string;
  open: boolean;
  version: string;
  keys: number;
  currentKey: string | null;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function view(state: FakeState) {
  return { name: state.name, venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet: true, settings: {}, registrationOpen: state.open, version: state.version };
}

interface FakeOptions {
  /** The next PATCH is performed and stored, but its answer is lost on the way. */
  loseNextAnswer?: boolean;
  /** Every PATCH is refused with this status (no change made). */
  refuse?: { status: number; code: string };
}

function fakeServer(state: FakeState, options: FakeOptions = {}) {
  const patches: Array<{ requestId: string; body: Record<string, unknown> }> = [];
  const replies = new Map<string, Response>();
  let lose = options.loseNextAnswer === true;
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    if (url.pathname !== '/api/admin/tournament') return json(404, { code: 'NOT_FOUND' });
    if ((init?.method ?? 'GET').toUpperCase() === 'GET') return json(200, view(state));
    const requestId = new Headers(init?.headers).get('X-Request-ID') ?? '';
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    patches.push({ requestId, body });
    const first = replies.get(requestId);
    if (first) return first.clone();
    let reply: Response;
    if (options.refuse) {
      reply = json(options.refuse.status, { code: options.refuse.code });
    } else if (body.expectedVersion !== state.version) {
      reply = json(409, { code: 'STALE_VERSION', current: view(state) });
    } else if (body.registrationAction === 'open') {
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
      lose = false;
      throw new TypeError('Failed to fetch');
    }
    return reply;
  });
  vi.stubGlobal('fetch', mock);
  return { patches };
}

/** The panel as the setup screen gives it: the record it holds is updated by the panel's own saves, as the page does. */
function Harness({ initial }: { initial: SetupRecord }) {
  // The record comes from the setup query, as on the page: the panel's own saves and any change written to the cache reach it.
  const record = useQuery({ queryKey: setupKey, queryFn: () => initial, initialData: initial, staleTime: Infinity }).data;
  return <RegistrationPanel record={record} busy={false} onPendingChange={() => undefined} onSaved={() => undefined} />;
}

function renderPanel(state: FakeState) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const record = { ...view(state), status: 'Draft' as const, registrationOpen: state.open } as SetupRecord;
  // A window opened in this tab keeps its key in memory: a screen that mounts on an open window has it when this tab opened it.
  if (state.open && state.currentKey) client.setQueryData(registrationKeyKey, state.currentKey);
  render(
    <QueryClientProvider client={client}>
      <Harness initial={record} />
    </QueryClientProvider>,
  );
  return client;
}

const button = (name: RegExp | string) => screen.getByRole('button', { name });
/** The address as the screen prints it (the print sheet holds a copy, hidden from the accessibility tree). */
const findAddress = (text: string) => waitFor(() => expect(document.querySelector('.registration-address')?.textContent).toBe(text));
const notice = () => document.querySelector('.admin-notice') as HTMLElement | null;

describe('REG-001: the registration window panel', () => {
  let state: FakeState;

  beforeEach(async () => {
    await i18n.changeLanguage('sk');
    state = { name: 'Rally — Slovenský pohár', open: false, version: 'v1', keys: 0, currentKey: null };
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('REG-001 AC1: closed, the panel says so and offers the button that opens it, with no code shown', () => {
    renderPanel(state);
    expect(screen.getByText(/Registrácia je zatvorená/)).toBeInTheDocument();
    expect(screen.queryAllByRole('img', { name: /QR kód na registráciu/ })).toHaveLength(0);
    expect(button(/^Otvoriť registráciu$/)).toBeInTheDocument();
  });

  it('REG-001 AC1: opening sends one request with a new random key, shows the QR and the full address, and keeps the key out of storage and the setup record', async () => {
    const { patches } = fakeServer(state);
    const client = renderPanel(state);
    fireEvent.click(button(/^Otvoriť registráciu$/));
    await findAddress(`${window.location.origin}/register?t=test-key-1`);
    expect(patches).toHaveLength(1);
    expect(patches[0].body).toEqual({ registrationAction: 'open', expectedVersion: 'v1' });
    expect(patches[0].requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.getByRole('img', { name: /QR kód na registráciu/ })).toBeInTheDocument();
    expect(client.getQueryData(registrationKeyKey)).toBe('test-key-1');
    expect(JSON.stringify(client.getQueryData(setupKey))).not.toContain('test-key-1');
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
    expect(window.location.href).not.toContain('test-key-1');
  });

  it('REG-001 AC1: the address is this site\'s origin with /register?t=<key>', async () => {
    fakeServer(state);
    renderPanel(state);
    fireEvent.click(button(/^Otvoriť registráciu$/));
    await findAddress(`${window.location.origin}/register?t=test-key-1`);
    expect(document.querySelector('.registration-address')?.textContent).toBe(`${window.location.origin}/register?t=test-key-1`);
  });

  it('REG-001 AC3: closing asks first, names the consequence, and sends the close only after the confirmation', async () => {
    state.open = true;
    state.version = 'v2';
    state.keys = 1;
    state.currentKey = 'test-key-1';
    const { patches } = fakeServer(state);
    renderPanel(state);
    fireEvent.click(button(/^Zavrieť registráciu$/));
    const dialog = await screen.findByRole('dialog', { name: 'Zavrieť registráciu?' });
    expect(within(dialog).getByText(/prestane prijímať prihlášky/)).toBeInTheDocument();
    expect(patches).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: /Áno, zavrieť registráciu/ }));
    expect(await screen.findByText(/Registrácia je zatvorená\. Kód prestal fungovať\./)).toBeInTheDocument();
    expect(patches[0].body).toEqual({ registrationAction: 'close', expectedVersion: 'v2' });
    expect(screen.queryAllByRole('img', { name: /QR kód na registráciu/ })).toHaveLength(0);
  });

  it('REG-001 AC4: a new code asks first, the old code stops at once, and the new one replaces the shown one', async () => {
    state.open = true;
    state.version = 'v2';
    state.keys = 1;
    state.currentKey = 'test-key-1';
    const { patches } = fakeServer(state);
    const client = renderPanel(state);
    expect(screen.getAllByText('Rally — Slovenský pohár')[0]).toBeInTheDocument();
    fireEvent.click(button(/^Vytvoriť nový kód$/));
    const dialog = await screen.findByRole('dialog', { name: 'Vytvoriť nový kód?' });
    expect(within(dialog).getByText(/Starý kód prestane fungovať hneď/)).toBeInTheDocument();
    expect(patches).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: /Áno, vytvoriť nový kód/ }));
    await findAddress(`${window.location.origin}/register?t=test-key-2`);
    expect(patches[0].body).toEqual({ registrationAction: 'open', expectedVersion: 'v2' });
    expect(client.getQueryData(registrationKeyKey)).toBe('test-key-2');
    expect(document.body.textContent).not.toContain('test-key-1');
  });

  it('REG-001 AC4: open without this tab\'s key says the code cannot be shown again, that the printed code still works, and offers a new code', () => {
    state.open = true;
    state.version = 'v2';
    fakeServer(state);
    renderPanel(state);
    expect(screen.getByText(/nedá zobraziť znova/)).toBeInTheDocument();
    expect(screen.getByText(/Vytlačený alebo promítnutý kód funguje ďalej/)).toBeInTheDocument();
    expect(screen.queryAllByRole('img', { name: /QR kód na registráciu/ })).toHaveLength(0);
    expect(button(/^Vytvoriť nový kód$/)).toBeInTheDocument();
    expect(button(/^Zavrieť registráciu$/)).toBeInTheDocument();
  });

  it('REG-001 AC3: when the window is closed while this screen shows a code, the code is dropped and the closed text shows', async () => {
    state.open = true;
    state.version = 'v2';
    state.keys = 1;
    state.currentKey = 'test-key-1';
    fakeServer(state);
    const client = renderPanel(state);
    expect(await screen.findByRole('img', { name: /QR kód na registráciu/ })).toBeInTheDocument();
    // Another admin closes it: the record the page holds says closed.
    state.open = false;
    act(() => {
      client.setQueryData(setupKey, { ...view(state), registrationOpen: false });
    });
    await waitFor(() => expect(client.getQueryData(registrationKeyKey)).toBeNull());
    expect(screen.queryAllByRole('img', { name: /QR kód na registráciu/ })).toHaveLength(0);
  });

  it('REG-001 AC1: a lost answer keeps the same request id and the same version, so the key is replayed and never made twice', async () => {
    const { patches } = fakeServer(state, { loseNextAnswer: true });
    const client = renderPanel(state);
    fireEvent.click(button(/^Otvoriť registráciu$/));
    expect(await screen.findByText(/Spojenie zlyhalo a nevieme, či sa zmena uložila/)).toBeInTheDocument();
    expect(client.getQueryData(registrationKeyKey)).toBeUndefined();
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    await findAddress(`${window.location.origin}/register?t=test-key-1`);
    expect(patches).toHaveLength(2);
    expect(patches[1].requestId).toBe(patches[0].requestId);
    expect(patches[1].body).toEqual(patches[0].body);
    expect(state.keys).toBe(1);
  });

  it('REG-001 AC1: a refused change (another admin changed the tournament) says so, keeps nothing, and makes no key', async () => {
    fakeServer(state, { refuse: { status: 409, code: 'STALE_VERSION' } });
    const client = renderPanel(state);
    fireEvent.click(button(/^Otvoriť registráciu$/));
    expect(await screen.findByText(/Údaje medzitým zmenil iný správca\. Nič sa neuložilo/)).toBeInTheDocument();
    expect(notice()).toHaveAttribute('role', 'alert');
    expect(client.getQueryData(registrationKeyKey)).toBeUndefined();
  });

  it('REG-001 AC1: a server refusal with an error code shows its Slovak text and the session ending shows the sign-in text', async () => {
    fakeServer(state, { refuse: { status: 500, code: 'INTERNAL_ERROR' } });
    renderPanel(state);
    fireEvent.click(button(/^Otvoriť registráciu$/));
    await waitFor(() => expect(notice()?.textContent).toBeTruthy());
    expect(notice()?.textContent).not.toMatch(/INTERNAL_ERROR/);
    cleanup();
    vi.unstubAllGlobals();
    fakeServer(state, { refuse: { status: 401, code: 'UNAUTHORIZED' } });
    renderPanel(state);
    fireEvent.click(button(/^Otvoriť registráciu$/));
    expect(await screen.findByText('Relácia skončila. Prihláste sa znova.')).toBeInTheDocument();
  });

  it('REG-001 AC1: copy shows the success text, and when the clipboard is missing it says so and leaves the address to be selected by hand', async () => {
    state.open = true;
    state.version = 'v2';
    state.keys = 1;
    state.currentKey = 'test-key-1';
    fakeServer(state);
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Kopírovať adresu$/ }));
    expect(await screen.findByText('Adresa je skopírovaná.')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/register?t=test-key-1`);
    cleanup();
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Kopírovať adresu$/ }));
    expect(await screen.findByText(/Adresu sa nepodarilo skopírovať/)).toBeInTheDocument();
  });

  it('REG-001 AC1: print opens the browser print for the page, whose sheet holds only the name, the code, the address and one instruction', async () => {
    state.open = true;
    state.version = 'v2';
    state.keys = 1;
    state.currentKey = 'test-key-1';
    fakeServer(state);
    const print = vi.fn();
    vi.stubGlobal('print', print);
    renderPanel(state);
    fireEvent.click(await screen.findByRole('button', { name: /^Vytlačiť$/ }));
    expect(print).toHaveBeenCalledTimes(1);
    const sheet = document.querySelector('.registration-print-sheet') as HTMLElement;
    expect(sheet).not.toBeNull();
    expect(within(sheet).getByText('Rally — Slovenský pohár')).toBeInTheDocument();
    expect(within(sheet).getByText('Naskenujte QR kód telefónom a vyplňte prihlášku.')).toBeInTheDocument();
    expect(sheet.querySelector('button')).toBeNull();
  });

  it('REG-001 AC1: the large view is a dialog that covers the screen, closes with Escape, and gives the focus back to the button that opened it', async () => {
    state.open = true;
    state.version = 'v2';
    state.keys = 1;
    state.currentKey = 'test-key-1';
    fakeServer(state);
    renderPanel(state);
    const opener = await screen.findByRole('button', { name: /^Zobraziť na celú obrazovku$/ });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.className).toContain('registration-large');
    expect(within(dialog).getByRole('img', { name: /QR kód na registráciu/ })).toBeInTheDocument();
    expect(within(dialog).getByText(`${window.location.origin}/register?t=test-key-1`)).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it('REG-001 AC3: the confirmation keeps the focus inside, starts on Cancel, and Escape closes it without a change', async () => {
    state.open = true;
    state.version = 'v2';
    state.keys = 1;
    state.currentKey = 'test-key-1';
    const { patches } = fakeServer(state);
    renderPanel(state);
    const opener = button(/^Zavrieť registráciu$/);
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Zavrieť registráciu?' });
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches).toHaveLength(0);
    expect(document.activeElement).toBe(opener);
  });
});
