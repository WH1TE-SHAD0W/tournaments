// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, notifyManager } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { SetupScreen } from '../SetupScreen';
import { divisionFormatsKey } from '../setup-api';

// Synthetic tournament and division names only; version tokens are fake.
interface Stored {
  name: string;
  venue: string;
  date: string;
  status: 'Draft';
  version: string;
  refereePinSet: boolean;
  settings: { matchFormats?: { group?: number; playoffRounds?: Record<string, number>; playoff?: number } };
}
interface Division { id: string; name: string; stage: string; bestOfOverrides: Record<string, unknown> }
interface Options { tournamentStatus?: number; divisionStatus?: number }

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake server: `divisions` is the live list, so a test can change a stage or an override as another admin would. */
function fakeServer(stored: Stored, divisions: Division[], options: Options = {}) {
  const calls: Array<{ path: string; method: string; body: Record<string, unknown> }> = [];
  const failRead = { on: false };
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (url.pathname === '/api/admin/tournament') {
      if (method === 'GET') return json(200, stored);
      calls.push({ path: url.pathname, method, body });
      if (options.tournamentStatus) return json(options.tournamentStatus, { code: 'STALE_VERSION' });
      const incoming = (body.settings as { matchFormats?: Stored['settings']['matchFormats'] } | undefined)?.matchFormats ?? {};
      const playoffRounds = { ...(stored.settings.matchFormats?.playoffRounds ?? {}), ...(incoming.playoffRounds ?? {}) };
      stored.settings = { matchFormats: { ...stored.settings.matchFormats, ...incoming, playoffRounds } };
      stored.version = 'v2';
      return json(200, stored);
    }
    if (/^\/api\/admin\/divisions\/?$/.test(url.pathname) && method === 'GET') {
      if (failRead.on) return json(500, { code: 'INTERNAL_SERVER_ERROR' });
      return json(200, divisions);
    }
    const match = /^\/api\/admin\/divisions\/([^/]+)$/.exec(url.pathname);
    if (match && method === 'PATCH') {
      calls.push({ path: url.pathname, method, body });
      if (options.divisionStatus) return json(options.divisionStatus, { code: 'MATCH_LOCKED' });
      const division = divisions.find((row) => row.id === match[1]);
      if (division) division.bestOfOverrides = JSON.parse(String(body.bestOfOverrides)) as Record<string, unknown>;
      return json(200, division ?? {});
    }
    return json(404, { code: 'NOT_FOUND' });
  }));
  return { calls, failRead };
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SetupScreen />
    </QueryClientProvider>,
  );
  return client;
}

/**
 * Runs a cache change and resolves once TanStack Query has told the screen about it. Query notifications go out on
 * the library's own scheduler (a `setTimeout(0)`), which `act` does not wait for, so without this a click right after
 * the change can still run against the previous render (#953). The resolve joins the same batch, after the observers.
 */
function setAndDeliver(change: () => void): Promise<void> {
  return new Promise((resolve) => {
    notifyManager.batch(() => {
      change();
      notifyManager.schedule(resolve);
    });
  });
}

/** The accessible name of a division's edit button (its aria-label). */
const editName = (division: string) => `Upraviť formát ${division}`;

const freshTournament = (): Stored => ({
  name: 'Rally — Slovenský pohár', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', version: 'v1', refereePinSet: true,
  settings: { matchFormats: { group: 3, playoffRounds: { '1': 5 } } },
});

const LOCKED_TEXT = 'Kategória už začala, preto sa jej formát zápasov nedá zmeniť. Formát sa dá meniť len pred jej začiatkom.';

describe('DIV-010 AC1: the tournament sets best-of per stage and round', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-010 AC1: shows the stored values, the default 3 for a round not set, the preliminary round and the prototype option texts', async () => {
    fakeServer(freshTournament(), []);
    renderScreen();
    expect(await screen.findByLabelText('1. kolo')).toHaveValue('5');
    expect(screen.getByLabelText('2. kolo')).toHaveValue('3');
    expect(screen.getByLabelText('Predkolo')).toHaveValue('3');
    expect(screen.getByLabelText('Skupinová fáza')).toHaveValue('3');
    expect(within(screen.getByLabelText('2. kolo')).getByRole('option', { name: 'Najlepší zo 7 · na 4 víťazné sety' })).toBeInTheDocument();
  });

  it('DIV-010 AC1: saving sends only the changed keys against the version the admin was looking at', async () => {
    const { calls } = fakeServer(freshTournament(), []);
    renderScreen();
    fireEvent.change(await screen.findByLabelText('2. kolo'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: /Uložiť formát zápasov/ }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ settings: { matchFormats: { playoffRounds: { '2': 7 } } }, expectedVersion: 'v1' });
    expect(await screen.findByText('Formát zápasov je uložený. Platí pre zápasy, ktoré ešte nevznikli.')).toBeInTheDocument();
  });

  it('DIV-010 AC1: a refused save (another admin changed the tournament) says so and keeps the typed value', async () => {
    fakeServer(freshTournament(), [], { tournamentStatus: 409 });
    renderScreen();
    fireEvent.change(await screen.findByLabelText('Skupinová fáza'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /Uložiť formát zápasov/ }));
    expect(await screen.findByText(/Údaje medzitým zmenil iný správca. Formát sa neuložil/)).toBeInTheDocument();
    expect(screen.getByLabelText('Skupinová fáza')).toHaveValue('5');
  });

  it('DIV-010 AC1: a tournament save that only changed the details does not refuse the format change (the pin follows)', async () => {
    const { calls } = fakeServer(freshTournament(), []);
    const client = renderScreen();
    fireEvent.change(await screen.findByLabelText('2. kolo'), { target: { value: '7' } });
    // Another change of the same tournament that leaves the formats as the admin saw them moves the version.
    await act(async () => {
      const current = client.getQueryData<Stored>(['admin', 'setup']);
      await setAndDeliver(() => client.setQueryData(['admin', 'setup'], { ...current, version: 'v1b' }));
    });
    fireEvent.click(screen.getByRole('button', { name: /Uložiť formát zápasov/ }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body.expectedVersion).toBe('v1b');
  });
});

describe('DIV-010 AC2: a division overrides any stage or round', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-010 AC2: saving one override keeps the other stored keys and removes with "as the tournament"', async () => {
    const divisions: Division[] = [
      { id: 'd-1', name: 'Deti do 18', stage: 'pool', bestOfOverrides: { group: 5, playoffRounds: { '1': 7, '3': 5 }, playoff: 3 } },
    ];
    const { calls } = fakeServer(freshTournament(), divisions);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: editName('Deti do 18') }));
    const round1 = await screen.findByLabelText('1. kolo', { selector: '#setup-division-d-1-1' });
    expect(round1).toHaveValue('7');
    fireEvent.change(round1, { target: { value: 'inherit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].path).toBe('/api/admin/divisions/d-1');
    expect(JSON.parse(String(calls[0].body.bestOfOverrides))).toEqual({ group: 5, playoffRounds: { '3': 5 }, playoff: 3 });
  });

  it('DIV-010 AC2: a division that has started is shown as locked, with no values and no editor', async () => {
    fakeServer(freshTournament(), [{ id: 'd-2', name: 'Muži 18–35', stage: 'group_stage', bestOfOverrides: { group: 5 } }]);
    renderScreen();
    expect(await screen.findByText(LOCKED_TEXT)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: editName('Muži 18–35') })).not.toBeInTheDocument();
    expect(screen.queryByText('Skupinová fáza', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('DIV-010 AC2: a refused division save (the server says the division is locked) gets its own text', async () => {
    fakeServer(freshTournament(), [{ id: 'd-3', name: 'Ženy', stage: 'pool', bestOfOverrides: {} }], { divisionStatus: 409 });
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: editName('Ženy') }));
    fireEvent.change(await screen.findByLabelText('Skupinová fáza', { selector: '#setup-division-d-3-group' }), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    expect(await screen.findByText(LOCKED_TEXT, { selector: '[role="alert"]' })).toBeInTheDocument();
  });

  it('DIV-010 AC2: when the division starts while its editor is open, the editor closes and the other edit buttons work again', async () => {
    const divisions: Division[] = [
      { id: 'd-4', name: 'Deti', stage: 'pool', bestOfOverrides: {} },
      { id: 'd-5', name: 'Ženy', stage: 'pool', bestOfOverrides: {} },
    ];
    fakeServer(freshTournament(), divisions);
    const client = renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: editName('Deti') }));
    expect(await screen.findByRole('button', { name: 'Uložiť formát kategórie' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: editName('Ženy') })).toBeDisabled();
    // Another admin starts the division: the list now says so.
    divisions[0].stage = 'started';
    await act(async () => {
      await client.invalidateQueries({ queryKey: divisionFormatsKey });
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Uložiť formát kategórie' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: editName('Ženy') })).toBeEnabled();
  });

  it('DIV-010 AC2: a value another admin changed since the editor opened is not overwritten; a second save goes through', async () => {
    const divisions: Division[] = [{ id: 'd-6', name: 'Deti', stage: 'pool', bestOfOverrides: { group: 5 } }];
    const { calls } = fakeServer(freshTournament(), divisions);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: editName('Deti') }));
    fireEvent.change(await screen.findByLabelText('Skupinová fáza', { selector: '#setup-division-d-6-group' }), { target: { value: '3' } });
    divisions[0].bestOfOverrides = { group: 7 };
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    expect(await screen.findByText(/Formát medzitým zmenil iný správca: Skupinová fáza: Najlepší zo 7/)).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    expect(screen.getByLabelText('Skupinová fáza', { selector: '#setup-division-d-6-group' })).toHaveValue('3');
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(JSON.parse(String(calls[0].body.bestOfOverrides))).toEqual({ group: 3 });
  });

  it('DIV-010 AC2: when the list cannot be read before a save, nothing is sent and the screen says it was not saved', async () => {
    const divisions: Division[] = [{ id: 'd-7', name: 'Deti', stage: 'pool', bestOfOverrides: {} }];
    const { calls, failRead } = fakeServer(freshTournament(), divisions);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: editName('Deti') }));
    fireEvent.change(await screen.findByLabelText('Skupinová fáza', { selector: '#setup-division-d-7-group' }), { target: { value: '5' } });
    failRead.on = true;
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    expect(await screen.findByText('Formát sa neuložil: kategórie sa nepodarilo načítať. Skúste to znova.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });
});
