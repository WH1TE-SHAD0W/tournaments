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
  tables: number;
  divisionStages: string[];
  applied: number;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function view(state: State) {
  return {
    name: state.name,
    date: '2026-12-29',
    venue: 'Bratislava',
    status: state.status,
    settings: {},
    refereePinSet: state.refereePinSet,
    registrationOpen: false,
    version: `v${state.version}`,
  };
}

interface FakeOptions {
  /** The next lifecycle request is applied, then its answer is lost. */
  loseNextAnswer?: boolean;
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
      const rows = Array.from({ length: state.tables }, (_, i) => ({ id: `t${i + 1}`, tournamentId: 'current', label: `Stôl ${i + 1}`, status: 'free', eventSeq: 0 }));
      return json(200, rows);
    }
    if (url.pathname === '/api/admin/divisions') {
      return json(
        200,
        state.divisionStages.map((stage, i) => ({ id: `d${i}`, name: `Kategória ${i + 1}`, stage, bestOfOverrides: {} })),
      );
    }
    if (url.pathname === '/api/admin/tournament' && method === 'GET') return json(200, view(state));
    if (url.pathname === '/api/admin/tournament' && method === 'PATCH') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { name?: string; expectedVersion?: string };
      if (body.expectedVersion !== `v${state.version}`) return json(409, { code: 'STALE_VERSION', current: view(state) });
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

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PanelHarness />
    </QueryClientProvider>,
  );
  return client;
}

const fresh = (over: Partial<State> = {}): State => ({
  name: 'Rally — Slovenský pohár',
  status: 'Draft',
  version: 1,
  refereePinSet: true,
  tables: 2,
  divisionStages: ['started'],
  applied: 0,
  ...over,
});

const button = (name: RegExp | string) => screen.getByRole('button', { name });
const queryButton = (name: RegExp | string) => screen.queryByRole('button', { name });
const notice = () => document.querySelector('.admin-notice') as HTMLElement | null;
const dialog = () => screen.queryByRole('dialog');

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
    fireEvent.click(button(/^Áno, spustiť turnaj$/));
    expect(await screen.findByText('Stav: Prebieha')).toBeTruthy();
    expect(server.lifecycle).toHaveLength(1);
    expect(server.lifecycle[0].path).toBe('start');
    expect(server.lifecycle[0].requestId).not.toBe('');
    expect(state.applied).toBe(1);
    expect(notice()?.textContent).toBe('Turnaj je spustený. Stav: Prebieha.');
    expect(queryButton(/^Spustiť turnaj$/)).toBeNull();
    expect(button(/^Ukončiť turnaj$/)).toBeTruthy();
  });

  it('ADM-002 AC2: the start dialog warns about what is missing, from the facts read, and still lets the admin confirm', async () => {
    fakeServer(fresh({ tables: 0, refereePinSet: false, divisionStages: ['pool', 'pool'] }));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    const text = dialog()?.textContent ?? '';
    expect(text).toContain('Ešte nie sú pridané žiadne stoly.');
    expect(text).toContain('Rozhodcovia nemajú PIN.');
    expect(text).toContain('Ešte nie je spustená žiadna kategória.');
    expect(button(/^Áno, spustiť turnaj$/)).toBeTruthy();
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
    expect(dialog()?.textContent).toContain('Ešte nie sú ukončené 2 kategórie.');
    expect(server.lifecycle).toHaveLength(0);
    fireEvent.click(button(/^Áno, ukončiť turnaj$/));
    expect(await screen.findByText('Stav: Ukončený')).toBeTruthy();
    expect(server.lifecycle[0].path).toBe('complete');
    expect(queryButton(/^Ukončiť turnaj$/)).toBeNull();
    expect(queryButton(/^Spustiť turnaj$/)).toBeNull();
    expect(notice()?.textContent).toBe('Turnaj je ukončený. Stav: Ukončený.');
    expect(screen.getByText('Turnaj je ukončený. Stav sa už nedá vrátiť späť.')).toBeTruthy();
  });

  it('ADM-002 AC2: a start refused because another admin already started it reads the record again and says so', async () => {
    const state = fresh();
    fakeServer(state);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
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
    state.status = 'Completed';
    state.version += 1;
    fireEvent.click(button(/^Áno, spustiť turnaj$/));
    expect(await screen.findByText(/Teraz je: Ukončený\. Nič sa nezmenilo\./)).toBeTruthy();
    expect(screen.getByText('Stav: Ukončený')).toBeTruthy();
    expect(state.applied).toBe(0);
  });

  it('ADM-002 AC2: after a lost answer only "Skúsiť znova" is offered, it sends the same request id, and the second answer is the state', async () => {
    const state = fresh();
    const server = fakeServer(state, { loseNextAnswer: true });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    fireEvent.click(button(/^Áno, spustiť turnaj$/));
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
    expect(notice()?.textContent).toBe('Turnaj je spustený. Stav: Prebieha.');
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
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SetupScreen />
      </QueryClientProvider>,
    );
    const name = (await screen.findByLabelText(/NÁZOV TURNAJA/)) as HTMLInputElement;
    fireEvent.change(name, { target: { value: 'Rozpísané meno' } });
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    fireEvent.click(button(/^Áno, spustiť turnaj$/));
    expect(await screen.findByText('Stav: Prebieha')).toBeTruthy();
    expect(name.value).toBe('Rozpísané meno');
    fireEvent.click(button(/^Uložiť nastavenie$/));
    await waitFor(() => expect(state.name).toBe('Rozpísané meno'));
    expect(state.version).toBeGreaterThan(2);
    expect(await screen.findByText('Nastavenie turnaja je uložené.')).toBeTruthy();
  });
});
