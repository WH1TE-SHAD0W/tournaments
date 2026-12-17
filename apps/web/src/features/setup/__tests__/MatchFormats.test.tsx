// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { SetupScreen } from '../SetupScreen';

// Synthetic tournament and division names only; version tokens are fake.
interface Stored {
  name: string;
  venue: string;
  date: string;
  status: 'Draft';
  version: string;
  refereePinSet: boolean;
  settings: Record<string, unknown>;
}
interface Division { id: string; name: string; stage: string; bestOfOverrides: Record<string, unknown> }

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeServer(stored: Stored, divisions: Division[], options: { tournamentStatus?: number; divisionStatus?: number } = {}) {
  const calls: Array<{ path: string; method: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (url.pathname === '/api/admin/tournament') {
      if (method === 'GET') return json(200, stored);
      calls.push({ path: url.pathname, method, body });
      if (options.tournamentStatus) return json(options.tournamentStatus, { code: 'STALE_VERSION' });
      Object.assign(stored, { settings: { ...stored.settings, ...(body.settings as Record<string, unknown>).matchFormats ? { matchFormats: { ...(stored.settings.matchFormats as object), ...((body.settings as { matchFormats: object }).matchFormats) } } : {} }, version: 'v2' });
      return json(200, stored);
    }
    if (/^\/api\/admin\/divisions\/?$/.test(url.pathname) && method === 'GET') return json(200, divisions);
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
  return { calls };
}

/** The accessible name of a division's edit button (its aria-label). */
const editName = (division: string) => `Upraviť formát ${division}`;

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SetupScreen />
    </QueryClientProvider>,
  );
}

const freshTournament = (): Stored => ({
  name: 'Rally — Slovenský pohár', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', version: 'v1', refereePinSet: true,
  settings: { matchFormats: { group: 3, playoffRounds: { '1': 5 } } },
});

describe('DIV-010 AC1: the tournament sets best-of per stage and round', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-010 AC1: shows the stored values, the default 3 for a round not set, and the prototype option texts', async () => {
    fakeServer(freshTournament(), []);
    renderScreen();
    const first = await screen.findByLabelText('1. kolo');
    expect(first).toHaveValue('5');
    expect(screen.getByLabelText('2. kolo')).toHaveValue('3');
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
    const group = await screen.findByLabelText('Skupinová fáza');
    fireEvent.change(group, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /Uložiť formát zápasov/ }));
    expect(await screen.findByText(/Údaje medzitým zmenil iný správca. Formát sa neuložil/)).toBeInTheDocument();
    expect(screen.getByLabelText('Skupinová fáza')).toHaveValue('5');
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

  it('DIV-010 AC2: a division that has left the pool stage is shown as locked and has no editor', async () => {
    fakeServer(freshTournament(), [{ id: 'd-2', name: 'Muži 18–35', stage: 'group_stage', bestOfOverrides: {} }]);
    renderScreen();
    expect(await screen.findByText('Kategória už začala skupinovú fázu, preto sa jej formát zápasov nedá zmeniť. Zápasy, ktoré vznikli, si zachovajú svoj počet setov.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: editName('Muži 18–35') })).not.toBeInTheDocument();
  });

  it('DIV-010 AC2: a refused division save (the server says the division is locked) gets its own text', async () => {
    fakeServer(freshTournament(), [{ id: 'd-3', name: 'Ženy', stage: 'pool', bestOfOverrides: {} }], { divisionStatus: 409 });
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: editName('Ženy') }));
    fireEvent.change(await screen.findByLabelText('Skupinová fáza', { selector: '#setup-division-d-3-group' }), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    expect(await screen.findByText(/Kategória už začala skupinovú fázu/, { selector: '[role="alert"]' })).toBeInTheDocument();
  });
});
