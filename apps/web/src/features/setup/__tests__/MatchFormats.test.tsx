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
  settings: { matchFormats?: { group?: number; playoffRows?: Record<string, number>; playoffRounds?: Record<string, number>; playoff?: number } };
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
      const playoffRows = { ...(stored.settings.matchFormats?.playoffRows ?? {}), ...(incoming.playoffRows ?? {}) };
      stored.settings = { matchFormats: { ...stored.settings.matchFormats, ...incoming, playoffRows } };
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
  settings: { matchFormats: { group: 3, playoffRows: { final: 5 } } },
});

/** The table of a panel: the tournament's (`setup-format`) or a division's editor (`setup-division-<id>`). */
const table = async (id: string) => {
  await waitFor(() => expect(document.getElementById(id)).not.toBeNull());
  return within(document.getElementById(id)!);
};
const short = (n: 3 | 5 | 7) => (n === 7 ? 'Najlepší zo 7' : `Najlepší z ${n}`);
/** A checkpoint by its row and column, as a screen reader names it. */
const pick = (scope: ReturnType<typeof within>, row: string, n: 3 | 5 | 7 | 'inherit', inherited: 3 | 5 | 7 = 3) =>
  scope.getByRole('button', { name: `${row}: ${n === 'inherit' ? `Ako v turnaji (${short(inherited)})` : short(n)}` });
/** The column selected in a row (the pressed checkpoint). */
const selectedIn = (scope: ReturnType<typeof within>, row: string) =>
  scope.getAllByRole('button', { pressed: true }).find((button: HTMLElement) => button.getAttribute('aria-label')?.startsWith(`${row}: `))?.getAttribute('aria-label');

const LOCKED_TEXT = 'Kategória už začala, preto sa jej formát zápasov nedá zmeniť. Formát sa dá meniť len pred jej začiatkom.';

describe('DIV-010 AC1: the tournament sets best-of per row, in a table of checkpoints', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-010 AC1: the table has the six rows and three columns; stored values and the default 3 are selected', async () => {
    fakeServer(freshTournament(), []);
    renderScreen();
    const formats = await table('setup-format');
    expect(formats.getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual([
      'Skupinová fáza', 'Predkolo', '1/32 a 1/64 finále', 'Osemfinále a šestnásťfinále', 'Semifinále a štvrťfinále', 'Finále a zápas o 3. miesto',
    ]);
    expect(formats.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Fáza', 'Najlepší z 3', 'Najlepší z 5', 'Najlepší zo 7']);
    expect(selectedIn(formats, 'Finále a zápas o 3. miesto')).toBe('Finále a zápas o 3. miesto: Najlepší z 5');
    expect(selectedIn(formats, 'Semifinále a štvrťfinále')).toBe('Semifinále a štvrťfinále: Najlepší z 3');
    expect(selectedIn(formats, 'Skupinová fáza')).toBe('Skupinová fáza: Najlepší z 3');
    expect(formats.getAllByRole('button', { pressed: true })).toHaveLength(6);
    expect(screen.getByText(/Kolá pavúka sa počítajú od finále/)).toBeInTheDocument();
  });

  it('DIV-010 AC1: saving sends only the changed rows against the version the admin was looking at', async () => {
    const { calls } = fakeServer(freshTournament(), []);
    renderScreen();
    const formats = await table('setup-format');
    fireEvent.click(pick(formats, 'Semifinále a štvrťfinále', 7));
    expect(pick(formats, 'Semifinále a štvrťfinále', 7)).toHaveAttribute('aria-pressed', 'true');
    expect(pick(formats, 'Semifinále a štvrťfinále', 3)).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: /Uložiť formát zápasov/ }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ settings: { matchFormats: { playoffRows: { semiFinal: 7 } } }, expectedVersion: 'v1' });
    expect(await screen.findByText('Formát zápasov je uložený. Platí pre zápasy, ktoré ešte nevznikli.')).toBeInTheDocument();
  });

  it('DIV-010 Default (old values): a value saved per round before shows under its row', async () => {
    const stored = freshTournament();
    stored.settings = { matchFormats: { group: 3, playoffRounds: { '7': 7, '0': 5 } } };
    fakeServer(stored, []);
    renderScreen();
    const formats = await table('setup-format');
    expect(selectedIn(formats, 'Finále a zápas o 3. miesto')).toBe('Finále a zápas o 3. miesto: Najlepší zo 7');
    expect(selectedIn(formats, 'Predkolo')).toBe('Predkolo: Najlepší z 5');
  });

  it('DIV-010 AC1: a refused save (another admin changed the tournament) says so and keeps the chosen value', async () => {
    fakeServer(freshTournament(), [], { tournamentStatus: 409 });
    renderScreen();
    const formats = await table('setup-format');
    fireEvent.click(pick(formats, 'Skupinová fáza', 5));
    fireEvent.click(screen.getByRole('button', { name: /Uložiť formát zápasov/ }));
    expect(await screen.findByText(/Údaje medzitým zmenil iný správca. Formát sa neuložil/)).toBeInTheDocument();
    expect(pick(formats, 'Skupinová fáza', 5)).toHaveAttribute('aria-pressed', 'true');
  });

  it('DIV-010 AC1: a tournament save that only changed the details does not refuse the format change (the pin follows)', async () => {
    const { calls } = fakeServer(freshTournament(), []);
    const client = renderScreen();
    fireEvent.click(pick(await table('setup-format'), 'Semifinále a štvrťfinále', 7));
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

describe('DIV-010 AC2: a division overrides any row; the table adds "Ako turnaj"', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-010 AC2: saving one override keeps the other stored keys and removes with "Ako turnaj"', async () => {
    const divisions: Division[] = [
      { id: 'd-1', name: 'Deti do 18', stage: 'pool', bestOfOverrides: { group: 5, playoffRows: { final: 7, semiFinal: 5 } } },
    ];
    const { calls } = fakeServer(freshTournament(), divisions);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: editName('Deti do 18') }));
    const editor = await table('setup-division-d-1');
    expect(editor.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Fáza', 'Najlepší z 3', 'Najlepší z 5', 'Najlepší zo 7', 'Ako turnaj']);
    expect(selectedIn(editor, 'Finále a zápas o 3. miesto')).toBe('Finále a zápas o 3. miesto: Najlepší zo 7');
    expect(selectedIn(editor, 'Predkolo')).toBe('Predkolo: Ako v turnaji (Najlepší z 3)');
    fireEvent.click(pick(editor, 'Finále a zápas o 3. miesto', 'inherit', 5));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].path).toBe('/api/admin/divisions/d-1');
    expect(JSON.parse(String(calls[0].body.bestOfOverrides))).toEqual({ group: 5, playoffRows: { semiFinal: 5 } });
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
    fireEvent.click(pick(await table('setup-division-d-3'), 'Skupinová fáza', 7));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    expect(await screen.findByText(LOCKED_TEXT, { selector: '[role="alert"]' })).toBeInTheDocument();
  });

  it('ADM-002 item 1 (#1448): a division that starts while its editor is open shows the locked text once after a save', async () => {
    const divisions: Division[] = [{ id: 'd-8', name: 'Deti', stage: 'pool', bestOfOverrides: {} }];
    fakeServer(freshTournament(), divisions);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: editName('Deti') }));
    fireEvent.click(pick(await table('setup-division-d-8'), 'Skupinová fáza', 7));
    // Another admin starts the division; the read before the save finds it started.
    divisions[0].stage = 'group_stage';
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    expect(await screen.findByText(LOCKED_TEXT, { selector: '[role="alert"]' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Uložiť formát kategórie' })).not.toBeInTheDocument());
    expect(screen.getAllByText(LOCKED_TEXT)).toHaveLength(1);
  });

  it('ADM-002 item 1 (#1448): a save the server refuses as locked shows the locked text once, also after the list is read again', async () => {
    const divisions: Division[] = [{ id: 'd-9', name: 'Ženy', stage: 'pool', bestOfOverrides: {} }];
    fakeServer(freshTournament(), divisions, { divisionStatus: 409 });
    const client = renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: editName('Ženy') }));
    fireEvent.click(pick(await table('setup-division-d-9'), 'Skupinová fáza', 7));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    expect(await screen.findByText(LOCKED_TEXT, { selector: '[role="alert"]' })).toBeInTheDocument();
    // The division has started on the server; the list read again says so.
    divisions[0].stage = 'group_stage';
    await act(async () => {
      await client.invalidateQueries({ queryKey: divisionFormatsKey });
    });
    await waitFor(() => expect(screen.getByText('Zamknuté')).toBeInTheDocument());
    expect(screen.getAllByText(LOCKED_TEXT)).toHaveLength(1);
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
    const editor = await table('setup-division-d-6');
    fireEvent.click(pick(editor, 'Skupinová fáza', 3));
    divisions[0].bestOfOverrides = { group: 7 };
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    expect(await screen.findByText(/Formát medzitým zmenil iný správca: Skupinová fáza: Najlepší zo 7/)).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    expect(pick(editor, 'Skupinová fáza', 3)).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(JSON.parse(String(calls[0].body.bestOfOverrides))).toEqual({ group: 3 });
  });

  it('DIV-010 AC2: when the list cannot be read before a save, nothing is sent and the screen says it was not saved', async () => {
    const divisions: Division[] = [{ id: 'd-7', name: 'Deti', stage: 'pool', bestOfOverrides: {} }];
    const { calls, failRead } = fakeServer(freshTournament(), divisions);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: editName('Deti') }));
    fireEvent.click(pick(await table('setup-division-d-7'), 'Skupinová fáza', 5));
    failRead.on = true;
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť formát kategórie' }));
    expect(await screen.findByText('Formát sa neuložil: kategórie sa nepodarilo načítať. Skúste to znova.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });
});
