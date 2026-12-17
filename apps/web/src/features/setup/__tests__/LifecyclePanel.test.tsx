// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { LifecyclePanel } from '../LifecyclePanel';
import { SetupScreen } from '../SetupScreen';
import { fetchSetup, setupKey, type SetupRecord } from '../setup-api';

// Synthetic values only. The fake answers like the server: the status moves Draft -> Running -> Completed, a refused step is a 400
// INVALID_STATE for status (no version is sent), every change moves the version, and a request id seen before gets its first answer.

type Status = 'Draft' | 'Running' | 'Completed';
interface State {
  name: string;
  status: Status;
  version: number;
  refereePinSet: boolean;
  registrationOpen: boolean;
  tables: number;
  divisionStages: string[];
  applied: number;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const TEST_KEY = 'test-key-not-real';

function view(state: State) {
  return {
    name: state.name,
    date: '2026-12-29',
    venue: 'Bratislava',
    status: state.status,
    settings: {},
    refereePinSet: state.refereePinSet,
    registrationOpen: state.registrationOpen,
    version: `v${state.version}`,
  };
}

interface FakeOptions {
  /** The next lifecycle request is applied, then its answer is lost. */
  loseNextAnswer?: boolean;
  /** The next lifecycle request is answered with this refusal and is not applied (a gateway failure, or still in progress). */
  answerNext?: { status: number; code: string };
  /** The tables read fails while this is true (read at every check, so it can be switched off in the test). */
  failTables?: boolean;
  /** The tables read waits for this promise (the dialog's check is still running). */
  gate?: Promise<void>;
}

function fakeServer(state: State, options: FakeOptions = {}) {
  const lifecycle: Array<{ path: string; requestId: string }> = [];
  const replies = new Map<string, Response>();
  let lose = options.loseNextAnswer === true;
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/admin/tables') {
      if (options.gate) await options.gate;
      if (options.failTables) return json(500, { code: 'INTERNAL_ERROR' });
      const rows = Array.from({ length: state.tables }, (_, i) => ({ id: `t${i + 1}`, tournamentId: 'current', label: `Stôl ${i + 1}`, status: 'free', eventSeq: 0 }));
      return json(200, rows);
    }
    if (url.pathname === '/api/admin/divisions') {
      return json(
        200,
        state.divisionStages.map((stage, i) => ({ id: `d${i}`, name: `Kategória ${i + 1}`, stage, bestOfOverrides: {} })),
      );
    }
    if (url.pathname === '/api/register') {
      const key = url.searchParams.get('t');
      return json(200, { open: state.registrationOpen, valid: state.registrationOpen && key === TEST_KEY, fields: { phone: false, email: false } });
    }
    if (url.pathname === '/api/admin/tournament' && method === 'GET') return json(200, view(state));
    if (url.pathname === '/api/admin/tournament' && method === 'PATCH') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { name?: string; expectedVersion?: string; registrationAction?: string };
      if (body.expectedVersion !== `v${state.version}`) return json(409, { code: 'STALE_VERSION', current: view(state) });
      if (body.registrationAction === 'open') {
        state.registrationOpen = true;
        state.version += 1;
        return json(200, { ...view(state), registrationKey: TEST_KEY });
      }
      if (body.name !== undefined) state.name = body.name;
      state.version += 1;
      return json(200, view(state));
    }
    const match = /^\/api\/admin\/tournament\/(start|complete)$/.exec(url.pathname);
    if (match && method === 'POST') {
      const requestId = new Headers(init?.headers).get('X-Request-ID') ?? '';
      lifecycle.push({ path: match[1], requestId });
      const first = replies.get(requestId);
      if (first) return first.clone();
      if (options.answerNext) {
        const refusal = options.answerNext;
        options.answerNext = undefined;
        return json(refusal.status, { code: refusal.code });
      }
      const needed: Status = match[1] === 'start' ? 'Draft' : 'Running';
      const to: Status = match[1] === 'start' ? 'Running' : 'Completed';
      let reply: Response;
      if (state.status !== needed) {
        reply = json(400, { code: 'INVALID_STATE', field: 'status' });
      } else {
        const from = state.status;
        state.status = to;
        state.version += 1;
        state.applied += 1;
        reply = json(200, { ...view(state), changes: { status: { from, to } } });
      }
      replies.set(requestId, reply.clone());
      if (lose) {
        lose = false;
        throw new TypeError('Failed to fetch');
      }
      return reply;
    }
    return json(404, { code: 'NOT_FOUND' });
  });
  vi.stubGlobal('fetch', mock);
  return { lifecycle };
}

/** The panel on the page, fed by the setup query as the screen is. */
function PanelHarness() {
  const record = useQuery({ queryKey: setupKey, queryFn: fetchSetup, staleTime: 0 }).data;
  if (record === undefined) return null;
  return <LifecyclePanel record={record as SetupRecord} busy={false} onPendingChange={() => undefined} onSaved={() => undefined} />;
}

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function renderPanel() {
  const client = newClient();
  render(
    <QueryClientProvider client={client}>
      <PanelHarness />
    </QueryClientProvider>,
  );
  return client;
}

/** The whole setup screen, with its own cache, as the page has it. */
function renderSetup() {
  const client = newClient();
  render(
    <QueryClientProvider client={client}>
      <SetupScreen />
    </QueryClientProvider>,
  );
  return client;
}

const fresh = (over: Partial<State> = {}): State => ({
  name: 'Rally — Slovenský pohár',
  status: 'Draft',
  version: 1,
  refereePinSet: true,
  registrationOpen: false,
  tables: 4,
  divisionStages: ['started'],
  applied: 0,
  ...over,
});

const button = (name: RegExp | string) => screen.getByRole('button', { name });
const queryButton = (name: RegExp | string) => screen.queryByRole('button', { name });
const notice = () => document.querySelector('.admin-notice') as HTMLElement | null;
const dialog = () => screen.queryByRole('dialog');
const qrImage = () => screen.queryAllByRole('img', { name: /QR kód na registráciu/ });

/** Waits until the dialog's check has answered (the confirm is on), then presses the confirm. */
async function confirmNow(name: RegExp) {
  await waitFor(() => expect(button(name)).toBeEnabled());
  fireEvent.click(button(name));
}

describe('ADM-002 AC2: the tournament lifecycle panel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('ADM-002 AC2: a draft shows its status in Slovak and the start button, and asks nothing yet', async () => {
    const server = fakeServer(fresh());
    renderPanel();
    expect(await screen.findByText('Stav: Koncept')).toBeTruthy();
    expect(button(/^Spustiť turnaj$/)).toBeTruthy();
    expect(server.lifecycle).toHaveLength(0);
    expect(dialog()).toBeNull();
  });

  it('ADM-002 AC2: start asks first with the focus on the safe button, and one confirmed request moves the status to Prebieha', async () => {
    const state = fresh();
    const server = fakeServer(state);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    expect(dialog()).toBeTruthy();
    expect(document.activeElement).toBe(button(/^Zrušiť$/));
    expect(server.lifecycle).toHaveLength(0);
    await confirmNow(/^Áno, spustiť turnaj$/);
    expect(await screen.findByText('Stav: Prebieha')).toBeTruthy();
    expect(server.lifecycle).toHaveLength(1);
    expect(server.lifecycle[0].path).toBe('start');
    expect(server.lifecycle[0].requestId).not.toBe('');
    expect(state.applied).toBe(1);
    expect(notice()?.textContent).toBe('Turnaj je spustený. Stav: „Prebieha“.');
    expect(queryButton(/^Spustiť turnaj$/)).toBeNull();
    expect(button(/^Ukončiť turnaj$/)).toBeTruthy();
  });

  it('ADM-002 AC2: the start dialog warns about what is missing, from the facts read, and still lets the admin confirm', async () => {
    fakeServer(fresh({ tables: 0, refereePinSet: false, divisionStages: ['pool', 'pool'] }));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    await waitFor(() => expect(dialog()?.textContent).toContain('Chýbajú 4 stoly.'));
    const text = dialog()?.textContent ?? '';
    expect(text).toContain('Podujatie musí mať aspoň 4 stoly.');
    expect(text).toContain('Rozhodcovia nemajú PIN.');
    expect(text).toContain('Ešte nie je spustená žiadna kategória.');
    await waitFor(() => expect(button(/^Áno, spustiť turnaj$/)).toBeEnabled());
  });

  it('ADM-002 AC2: a start with 1 to 3 tables warns about the tables still missing, in the plural that fits', async () => {
    fakeServer(fresh({ tables: 1 }));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    await waitFor(() => expect(dialog()?.textContent).toContain('Chýbajú 3 stoly.'));
  });

  it('ADM-002 AC2: while the dialog reads the tables, divisions and the record again it says so and the confirm is off', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fakeServer(fresh(), { gate });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    expect(await screen.findByText('Overuje sa…')).toBeTruthy();
    expect(button(/^Áno, spustiť turnaj$/)).toBeDisabled();
    release();
    await waitFor(() => expect(button(/^Áno, spustiť turnaj$/)).toBeEnabled());
    expect(screen.queryByText('Overuje sa…')).toBeNull();
  });

  it('ADM-002 AC2: a read that fails is named in the dialog, never read as "nothing missing"; the admin may still confirm, and a retry reads it again', async () => {
    const options: FakeOptions = { failTables: true };
    const state = fresh({ tables: 0 });
    fakeServer(state, options);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    expect(await screen.findByText('Stoly sa nepodarilo overiť.')).toBeTruthy();
    expect(dialog()?.textContent).toContain('Turnaj môžete potvrdiť aj bez overenia.');
    expect(dialog()?.textContent).not.toContain('Podujatie musí mať aspoň 4 stoly.');
    expect(button(/^Áno, spustiť turnaj$/)).toBeEnabled();
    options.failTables = false;
    fireEvent.click(button(/^Overiť znova$/));
    await waitFor(() => expect(dialog()?.textContent).toContain('Chýbajú 4 stoly.'));
    expect(screen.queryByText('Stoly sa nepodarilo overiť.')).toBeNull();
  });

  it('ADM-002 AC2: Escape closes the start dialog without a request, and the focus goes back to the start button', async () => {
    const server = fakeServer(fresh());
    renderPanel();
    const start = await screen.findByRole('button', { name: /^Spustiť turnaj$/ });
    start.focus();
    fireEvent.click(start);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(dialog()).toBeNull());
    expect(server.lifecycle).toHaveLength(0);
    expect(document.activeElement).toBe(start);
  });

  it('ADM-002 AC2: a running tournament asks before completing, names the open divisions in plural form, and completes to Ukončený', async () => {
    const server = fakeServer(fresh({ status: 'Running', divisionStages: ['completed', 'started', 'playoffs'] }));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Ukončiť turnaj$/ }));
    await waitFor(() => expect(dialog()?.textContent).toContain('Ešte nie sú dokončené 2 kategórie.'));
    expect(server.lifecycle).toHaveLength(0);
    await confirmNow(/^Áno, ukončiť turnaj$/);
    expect(await screen.findByText('Stav: Ukončený')).toBeTruthy();
    expect(server.lifecycle[0].path).toBe('complete');
    expect(queryButton(/^Ukončiť turnaj$/)).toBeNull();
    expect(queryButton(/^Spustiť turnaj$/)).toBeNull();
    expect(notice()?.textContent).toBe('Turnaj je ukončený. Stav: „Ukončený“.');
    expect(screen.getByText('Turnaj je ukončený. Stav sa už nedá vrátiť späť.')).toBeTruthy();
  });

  it('ADM-002 AC2: a start refused because another admin already started it reads the record again and says so', async () => {
    const state = fresh();
    fakeServer(state);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    await waitFor(() => expect(button(/^Áno, spustiť turnaj$/)).toBeEnabled());
    // Another admin starts first: the server moves, this screen still shows the draft.
    state.status = 'Running';
    state.version += 1;
    fireEvent.click(button(/^Áno, spustiť turnaj$/));
    expect(await screen.findByText('Turnaj už spustil iný správca.')).toBeTruthy();
    expect(screen.getByText('Stav: Prebieha')).toBeTruthy();
    expect(queryButton(/^Spustiť turnaj$/)).toBeNull();
  });

  it('ADM-002 AC2: a second refused start, after the status moved on to Ukončený, says the status now and changes nothing', async () => {
    const state = fresh();
    fakeServer(state);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    await waitFor(() => expect(button(/^Áno, spustiť turnaj$/)).toBeEnabled());
    state.status = 'Completed';
    state.version += 1;
    fireEvent.click(button(/^Áno, spustiť turnaj$/));
    expect(await screen.findByText(/Teraz je: „Ukončený“\. Vaša žiadosť nič nezmenila\./)).toBeTruthy();
    expect(screen.getByText('Stav: Ukončený')).toBeTruthy();
    expect(state.applied).toBe(0);
  });

  it('ADM-002 AC2: after a lost answer only "Skúsiť znova" is offered, it sends the same request id, and the second answer is the state', async () => {
    const state = fresh();
    const server = fakeServer(state, { loseNextAnswer: true });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    await confirmNow(/^Áno, spustiť turnaj$/);
    expect(await screen.findByText(/Spojenie zlyhalo a nevieme/)).toBeTruthy();
    // While the answer is missing the next step and the opposite are not offered.
    expect(queryButton(/^Spustiť turnaj$/)).toBeNull();
    expect(queryButton(/^Ukončiť turnaj$/)).toBeNull();
    expect(state.applied).toBe(1);
    fireEvent.click(button(/^Skúsiť znova$/));
    expect(await screen.findByText('Stav: Prebieha')).toBeTruthy();
    expect(server.lifecycle).toHaveLength(2);
    expect(server.lifecycle[1].requestId).toBe(server.lifecycle[0].requestId);
    // The retry was answered by replay: the change was applied once.
    expect(state.applied).toBe(1);
    expect(notice()?.textContent).toBe('Turnaj je spustený. Stav: „Prebieha“.');
  });

  it('ADM-002 AC2: an answer that says the request is still in progress keeps the attempt: the retry sends the same request id', async () => {
    const state = fresh();
    const server = fakeServer(state, { answerNext: { status: 409, code: 'REQUEST_IN_PROGRESS' } });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    await confirmNow(/^Áno, spustiť turnaj$/);
    expect(await screen.findByText(/Spojenie zlyhalo a nevieme/)).toBeTruthy();
    fireEvent.click(button(/^Skúsiť znova$/));
    expect(await screen.findByText('Stav: Prebieha')).toBeTruthy();
    expect(server.lifecycle).toHaveLength(2);
    expect(server.lifecycle[1].requestId).toBe(server.lifecycle[0].requestId);
    expect(state.applied).toBe(1);
  });

  it('ADM-002 AC2: a gateway answer from 520 up keeps the attempt the same way: the retry sends the same request id', async () => {
    const state = fresh();
    const server = fakeServer(state, { answerNext: { status: 521, code: 'INTERNAL_ERROR' } });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    await confirmNow(/^Áno, spustiť turnaj$/);
    expect(await screen.findByText(/Spojenie zlyhalo a nevieme/)).toBeTruthy();
    fireEvent.click(button(/^Skúsiť znova$/));
    expect(await screen.findByText('Stav: Prebieha')).toBeTruthy();
    expect(server.lifecycle[1].requestId).toBe(server.lifecycle[0].requestId);
    expect(state.applied).toBe(1);
  });

  it('ADM-002 AC2: a retry after a lost start never shows the replayed answer: the record read again is what the screen shows', async () => {
    const state = fresh();
    fakeServer(state, { loseNextAnswer: true });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    await confirmNow(/^Áno, spustiť turnaj$/);
    expect(await screen.findByText(/Spojenie zlyhalo a nevieme/)).toBeTruthy();
    // Another admin completes the tournament while the answer is missing.
    state.status = 'Completed';
    state.version += 1;
    fireEvent.click(button(/^Skúsiť znova$/));
    expect(await screen.findByText('Stav: Ukončený')).toBeTruthy();
    // The replay said Running; the screen must not go back to it, nor offer the completion as its next step.
    expect(queryButton(/^Ukončiť turnaj$/)).toBeNull();
    expect(queryButton(/^Spustiť turnaj$/)).toBeNull();
    expect(notice()?.textContent).toMatch(/^Zmena sa uložila\. Stav sa medzitým zmenil, teraz je: „Ukončený“\.$/);
  });

  it('ADM-002 AC2: after a lost start, opening registration and retrying keeps the QR on the screen: the retry reads the record again', async () => {
    const state = fresh();
    fakeServer(state, { loseNextAnswer: true });
    renderSetup();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    await confirmNow(/^Áno, spustiť turnaj$/);
    expect(await screen.findByText(/Spojenie zlyhalo a nevieme/)).toBeTruthy();
    // The screen still holds the draft version: the first try to open is refused as stale, and the record is read again.
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    expect(await screen.findByText('Stav: Prebieha')).toBeTruthy();
    fireEvent.click(button(/^Otvoriť registráciu$/));
    await waitFor(() => expect(qrImage().length).toBeGreaterThan(0));
    fireEvent.click(button(/^Skúsiť znova$/));
    expect(await screen.findByText('Turnaj je spustený. Stav: „Prebieha“.')).toBeTruthy();
    expect(qrImage().length).toBeGreaterThan(0);
    expect(screen.getByText('Stav: Prebieha')).toBeTruthy();
  });

  it('ADM-002 AC2: after a lost start, another admin completing and the retry shows Ukončený with no completion button', async () => {
    const state = fresh();
    fakeServer(state, { loseNextAnswer: true });
    renderSetup();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    await confirmNow(/^Áno, spustiť turnaj$/);
    expect(await screen.findByText(/Spojenie zlyhalo a nevieme/)).toBeTruthy();
    state.status = 'Completed';
    state.version += 1;
    fireEvent.click(button(/^Skúsiť znova$/));
    expect(await screen.findByText('Stav: Ukončený')).toBeTruthy();
    expect(queryButton(/^Ukončiť turnaj$/)).toBeNull();
    expect(screen.getByText('Turnaj je ukončený. Stav sa už nedá vrátiť späť.')).toBeTruthy();
  });
});

describe('ADM-002 AC2: the lifecycle on the setup screen keeps the other forms working', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-002 AC2: a half-typed name survives a start, and the details save afterwards works on the new version', async () => {
    const state = fresh();
    fakeServer(state);
    renderSetup();
    const name = (await screen.findByLabelText(/NÁZOV TURNAJA/)) as HTMLInputElement;
    fireEvent.change(name, { target: { value: 'Rozpísané meno' } });
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    await confirmNow(/^Áno, spustiť turnaj$/);
    expect(await screen.findByText('Stav: Prebieha')).toBeTruthy();
    expect(name.value).toBe('Rozpísané meno');
    fireEvent.click(button(/^Uložiť nastavenie$/));
    await waitFor(() => expect(state.name).toBe('Rozpísané meno'));
    expect(state.version).toBeGreaterThan(2);
    expect(await screen.findByText('Nastavenie turnaja je uložené.')).toBeTruthy();
  });
});
