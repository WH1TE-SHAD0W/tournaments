// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';
import { RefereeMatchList } from '../MatchList';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { noteDiscarded, peekDiscardedNotice, resetSignOutOutbox } from '../sign-out-outbox';

const mockNavigate = vi.fn();
const mockGet = vi.fn();
const mockStart = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useRouter: () => ({ preloadRoute: async () => undefined, navigate: mockNavigate }),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
const translation = { t: stableT };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
// The same paths as the server: GET /api/referee/matches and POST /api/referee/matches/:id/start.
vi.mock('@/lib/api', () => ({
  api: { api: { referee: { matches: { $get: (...a: unknown[]) => mockGet(...a), ':id': { start: { $post: (...a: unknown[]) => mockStart(...a) } } } } } },
}));

type M = Record<string, unknown>;
const match = (over: M = {}): M => ({
  id: 'm1', version: 3, status: 'scheduled', stage: 'group', round: 1, queuePosition: 1, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: null, lock: 'none', score: null, ...over,
});
const list = (tables: M[], rest: M[] = []) => ({ tables, rest });
const table = (id: string, label: string, matches: M[], status = 'free') => ({ id, label, status, matches });
const reply = (data: unknown) => ({ json: async () => data });

function renderList() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const live = makeLiveClient(client);
  return render(<QueryClientProvider client={client}><LiveProvider client={live.client}><RefereeMatchList /></LiveProvider></QueryClientProvider>);
}

async function openSheetFor(pair: string) {
  fireEvent.click((await screen.findByText(new RegExp(pair))).closest('button')!);
  await screen.findByRole('dialog');
}

describe('SCO-002, SCO-003: the referee match list and starting a match', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });
  afterEach(() => cleanup());

  it('SCO-002 AC2: one list grouped by table, each table\'s next matches first, then the rest', async () => {
    mockGet.mockResolvedValue(reply(list(
      [table('t1', '1', [match({ id: 'c', status: 'called', playerA: { id: 'x', name: 'Peter Novák' } }), match({ id: 'q' })]), table('t2', '2', [match({ id: 'z', playerA: { id: 'y', name: 'Lucia Szabová' } })])],
      [match({ id: 'r', status: 'called', playerA: { id: 'w', name: 'Martin Tóth' } })],
    )));
    renderList();
    const sections = await screen.findAllByRole('region');
    expect(sections).toHaveLength(3);
    expect(within(sections[0]).getAllByRole('button').map((b) => b.textContent)).toEqual([
      expect.stringContaining('list.status_called'), expect.stringContaining('list.status_scheduled'),
    ]);
    expect(within(sections[0]).getAllByRole('button')[0].textContent).toContain('Peter Novák');
    expect(sections[1].textContent).toContain('Lucia Szabová');
    expect(sections[2].getAttribute('aria-label')).toBe('list.rest_heading');
    expect(sections[2].textContent).toContain('Martin Tóth');
  });

  it('SCO-002 AC3: a match live on another device shows as live with the referee name, cannot be started, and shows no device id', async () => {
    mockGet.mockResolvedValue(reply(list([table('t1', '1', [match({ id: 'l', status: 'in_play', lock: 'other', refereeName: 'Dušan', score: { currentSet: 1, pointsA: 4, pointsB: 2, setsA: 0, setsB: 0 } })], 'in_play')])));
    renderList();
    const row = (await screen.findByText(/list.status_live/)).closest('li')!;
    // Not a start: the only button is the takeover of the match (SCO-004 AC2), never the start sheet.
    expect(row.querySelectorAll('button')).toHaveLength(1);
    expect(row.querySelector('button')!.textContent).toBe('takeover.open');
    expect(row.textContent).toContain('list.live_referee{"name":"Dušan"}');
    expect(row.textContent).toContain('list.sets_points');
    expect(document.body.textContent).not.toMatch(/lockDevice|deviceId|"age"|"sex"/);
  });

  it('SCO-002 AC1: a match this device holds is on top and opens directly, without the start sheet', async () => {
    mockGet.mockResolvedValue(reply(list([table('t1', '1', [match({ id: 'mine', status: 'in_play', lock: 'own', refereeName: 'Dušan' }), match({ id: 'q' })], 'in_play')])));
    renderList();
    const open = await screen.findByText('list.own_open');
    fireEvent.click(open.closest('button')!);
    expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee/match/$id', params: { tournamentId: '', id: 'mine' } });
    expect(screen.queryByRole('dialog')).toBeNull();
    // It is not listed a second time under its table.
    expect(screen.getAllByText(/Jozef Horváth/)).toHaveLength(2);
  });

  it('SCO-002 AC1: an empty list says so', async () => {
    mockGet.mockResolvedValue(reply(list([])));
    renderList();
    expect(await screen.findByText('list.empty')).toBeTruthy();
  });

  it('SCO-002 AC1: the list is asked with this device\'s id in the header and refreshed on a timer kept in one place', async () => {
    mockGet.mockResolvedValue(reply(list([])));
    renderList();
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    expect(mockGet.mock.calls[0][1].headers['x-device-id']).toBeTruthy();
    const { refereeMatchesOptions, FALLBACK_REFRESH_MS, DOWN_REFRESH_MS } = await import('../matches-query');
    expect(refereeMatchesOptions().refetchInterval).toBe(FALLBACK_REFRESH_MS);
    expect(DOWN_REFRESH_MS).toBe(3000);
  });

  it('SCO-002 AC1: without a session (401) the screen goes back to the PIN', async () => {
    mockGet.mockRejectedValue(new RpcError(401, 'UNAUTHORIZED'));
    renderList();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee/pin', params: { tournamentId: '' }, replace: true }));
  });

  it('SCO-002 AC1: with no connection the last list stays and an offline badge shows', async () => {
    mockGet.mockResolvedValueOnce(reply(list([table('t1', '1', [match()])])));
    mockGet.mockRejectedValue(new RpcNetworkError(false));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><RefereeMatchList /></QueryClientProvider>);
    await screen.findByText(/Jozef Horváth/);
    await client.refetchQueries({ queryKey: ['referee', 'matches'] });
    await waitFor(() => expect(screen.getByText('list.offline')).toBeTruthy());
    expect(screen.getByText(/Jozef Horváth/)).toBeTruthy();
  });

  it('SCO-003 AC1: the start needs a name and a first server; with both it sends version, name, server and device id', async () => {
    mockGet.mockResolvedValue(reply(list([table('t1', '1', [match()])])));
    mockStart.mockResolvedValue({ ok: true });
    renderList();
    await openSheetFor('Jozef Horváth');
    // No first server yet: the start button stays disabled (SCO-015 AC3).
    expect((screen.getByText('start.button') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(screen.getByRole('group')).getByText('Mária Kováčová'));
    fireEvent.click(screen.getByText('start.button'));
    expect(await screen.findByText('start.error_name')).toBeTruthy();
    expect(mockStart).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: '  Dušan Hudák ' } });
    fireEvent.click(screen.getByText('start.button'));
    await waitFor(() => expect(mockStart).toHaveBeenCalledTimes(1));
    const arg = mockStart.mock.calls[0][0];
    expect(arg.param).toEqual({ id: 'm1' });
    expect(arg.json).toMatchObject({ version: 3, refereeName: 'Dušan Hudák', firstServer: 'B', startLeft: 'A' });
    expect(typeof arg.json.deviceId).toBe('string');
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee/match/$id', params: { tournamentId: '', id: 'm1' } }));
  });

  it('SCO-003 AC1: a name over 40 characters is refused before sending', async () => {
    mockGet.mockResolvedValue(reply(list([table('t1', '1', [match()])])));
    renderList();
    await openSheetFor('Jozef Horváth');
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'a'.repeat(41) } });
    fireEvent.click(within(screen.getByRole('group')).getByText('Jozef Horváth'));
    fireEvent.click(screen.getByText('start.button'));
    expect(await screen.findByText('start.error_name')).toBeTruthy();
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('SCO-003 AC1: the name is remembered on this device for the next match', async () => {
    mockGet.mockResolvedValue(reply(list([table('t1', '1', [match()])])));
    mockStart.mockResolvedValue({ ok: true });
    renderList();
    await openSheetFor('Jozef Horváth');
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
    fireEvent.click(within(screen.getByRole('group')).getByText('Jozef Horváth'));
    fireEvent.click(screen.getByText('start.button'));
    await waitFor(() => expect(mockStart).toHaveBeenCalled());
    cleanup();
    renderList();
    await openSheetFor('Jozef Horváth');
    expect((screen.getByLabelText('start.name_label') as HTMLInputElement).value).toBe('Dušan Hudák');
  });

  it('SCO-003 AC2: one tap cannot start two matches: a second tap while the first is on its way sends nothing', async () => {
    mockGet.mockResolvedValue(reply(list([table('t1', '1', [match()])])));
    let release: (v: unknown) => void = () => {};
    mockStart.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    renderList();
    await openSheetFor('Jozef Horváth');
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
    fireEvent.click(within(screen.getByRole('group')).getByText('Jozef Horváth'));
    const button = screen.getByText('start.button');
    fireEvent.click(button);
    fireEvent.submit(document.querySelector('form')!);
    fireEvent.submit(document.querySelector('form')!);
    expect(mockStart).toHaveBeenCalledTimes(1);
    release({ ok: true });
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  });

  // 'list': the start can no longer happen, so the sheet closes and the list says why. 'sheet': the sheet stays with the name.
  const refusals: [string, unknown, string, 'list' | 'sheet'][] = [
    ['already live', new RpcError(409, 'MATCH_ALREADY_LIVE'), 'start.error_already_live', 'list'],
    ['player or table in play elsewhere', new RpcError(409, 'INVALID_STATE'), 'start.error_invalid_state', 'list'],
    ['stale version', new RpcError(409, 'STALE_VERSION'), 'start.error_stale', 'sheet'],
    ['server busy', new RpcError(503, 'SERVER_BUSY'), 'start.error_busy', 'sheet'],
    ['lost answer', new RpcNetworkError(false), 'start.error_lost', 'sheet'],
  ];
  for (const [name, error, text, where] of refusals) {
    it(`SCO-003 AC2: ${name} is shown in Slovak, the name stays, and the list is reloaded where the server answered`, async () => {
      mockGet.mockResolvedValue(reply(list([table('t1', '1', [match()])])));
      mockStart.mockRejectedValueOnce(error);
      renderList();
      await openSheetFor('Jozef Horváth');
      fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
      fireEvent.click(within(screen.getByRole('group')).getByText('Jozef Horváth'));
      const before = mockGet.mock.calls.length;
      fireEvent.click(screen.getByText('start.button'));
      expect(await screen.findByText(text)).toBeTruthy();
      if (where === 'list') {
        expect(screen.queryByRole('dialog')).toBeNull();
      } else {
        expect((screen.getByLabelText('start.name_label') as HTMLInputElement).value).toBe('Dušan Hudák');
      }
      expect(mockNavigate).not.toHaveBeenCalled();
      if (error instanceof RpcError) await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThan(before));
    });
  }

  it('SCO-003 AC2: after a stale version the next try sends the new version from the reloaded list', async () => {
    mockGet.mockResolvedValueOnce(reply(list([table('t1', '1', [match({ version: 3 })])])));
    mockGet.mockResolvedValue(reply(list([table('t1', '1', [match({ version: 4 })])])));
    mockStart.mockRejectedValueOnce(new RpcError(409, 'STALE_VERSION'));
    mockStart.mockResolvedValueOnce({ ok: true });
    renderList();
    await openSheetFor('Jozef Horváth');
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
    fireEvent.click(within(screen.getByRole('group')).getByText('Jozef Horváth'));
    fireEvent.click(screen.getByText('start.button'));
    await screen.findByText('start.error_stale');
    await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThan(1));
    await new Promise((r) => setTimeout(r, 50));
    fireEvent.click(screen.getByText('start.button'));
    await waitFor(() => expect(mockStart).toHaveBeenCalledTimes(2));
    expect(mockStart.mock.calls[1][0].json.version).toBe(4);
  });

  it('SCO-003 AC1: a session that ended during the start goes back to the PIN', async () => {
    mockGet.mockResolvedValue(reply(list([table('t1', '1', [match()])])));
    mockStart.mockRejectedValueOnce(new RpcError(401, 'UNAUTHORIZED'));
    renderList();
    await openSheetFor('Jozef Horváth');
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
    fireEvent.click(within(screen.getByRole('group')).getByText('Jozef Horváth'));
    fireEvent.click(screen.getByText('start.button'));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee/pin', params: { tournamentId: '' }, replace: true }));
  });
  it('SCO-002 AC1: with the browser offline the request waits (fetch paused) and the offline badge shows', async () => {
    onlineManager.setOnline(false);
    try {
      mockGet.mockResolvedValue(reply(list([])));
      renderList();
      expect(await screen.findByText('list.offline')).toBeTruthy();
      expect(mockGet).not.toHaveBeenCalled();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('SCO-003 AC2: after a stale version a match with other players or another table is not rebound: the list says it changed and the sheet closes', async () => {
    mockGet.mockResolvedValueOnce(reply(list([table('t1', '1', [match({ version: 3 })])])));
    mockGet.mockResolvedValue(reply(list([table('t1', '1', [match({ version: 4, playerA: { id: 'x', name: 'Peter Novák' } })])])));
    mockStart.mockRejectedValueOnce(new RpcError(409, 'STALE_VERSION'));
    renderList();
    await openSheetFor('Jozef Horváth');
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
    fireEvent.click(within(screen.getByRole('group')).getByText('Jozef Horváth'));
    fireEvent.click(screen.getByText('start.button'));
    expect(await screen.findByText('start.error_changed')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mockStart).toHaveBeenCalledTimes(1);
  });

  it('SCO-003 AC2: after a stale version a match another device has started is refused as already live', async () => {
    mockGet.mockResolvedValueOnce(reply(list([table('t1', '1', [match({ version: 3 })])])));
    mockGet.mockResolvedValue(reply(list([table('t1', '1', [match({ version: 4, status: 'in_play', lock: 'other', refereeName: 'Eva Mrázová' })], 'in_play')])));
    mockStart.mockRejectedValueOnce(new RpcError(409, 'STALE_VERSION'));
    renderList();
    await openSheetFor('Jozef Horváth');
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
    fireEvent.click(within(screen.getByRole('group')).getByText('Jozef Horváth'));
    fireEvent.click(screen.getByText('start.button'));
    expect(await screen.findByText('start.error_already_live')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('SCO-003 AC2: a late list after a stale version never reopens a closed sheet or replaces another match\'s sheet', async () => {
    const other = match({ id: 'm2', playerA: { id: 'c', name: 'Peter Novák' }, playerB: { id: 'd', name: 'Lucia Szabová' } });
    let answer: (value: unknown) => void = () => undefined;
    mockGet.mockResolvedValueOnce(reply(list([table('t1', '1', [match({ version: 3 }), other])])));
    mockGet.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    mockStart.mockRejectedValueOnce(new RpcError(409, 'STALE_VERSION'));
    renderList();
    await openSheetFor('Jozef Horváth');
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
    fireEvent.click(within(screen.getByRole('group')).getByText('Jozef Horváth'));
    fireEvent.click(screen.getByText('start.button'));
    await screen.findByText('start.error_stale');
    // The list is still on its way: the referee gives up on this match and opens another one.
    fireEvent.click(screen.getByText('start.cancel'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openSheetFor('Peter Novák');
    answer(reply(list([table('t1', '1', [match({ version: 4, round: 9 }), other])])));
    await screen.findByText(/"round":9/);
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getAllByText('Peter Novák').length).toBeGreaterThan(0);
    expect(sheet.queryByText('Jozef Horváth')).toBeNull();
    expect((sheet.getByRole('radio', { name: 'Lucia Szabová' }) as HTMLInputElement).checked).toBe(false);
  });

  it('SCO-003 AC2: after a stale version with nothing changed the sheet keeps the name and takes the new version', async () => {
    mockGet.mockResolvedValueOnce(reply(list([table('t1', '1', [match({ version: 3 })])])));
    mockGet.mockResolvedValue(reply(list([table('t1', '1', [match({ version: 4 })])])));
    mockStart.mockRejectedValueOnce(new RpcError(409, 'STALE_VERSION'));
    mockStart.mockResolvedValueOnce({ ok: true });
    renderList();
    await openSheetFor('Jozef Horváth');
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
    fireEvent.click(within(screen.getByRole('group')).getByText('Jozef Horváth'));
    fireEvent.click(screen.getByText('start.button'));
    await screen.findByText('start.error_stale');
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    expect((screen.getByLabelText('start.name_label') as HTMLInputElement).value).toBe('Dušan Hudák');
    await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThan(1));
    await new Promise((r) => setTimeout(r, 50));
    fireEvent.click(screen.getByText('start.button'));
    await waitFor(() => expect(mockStart).toHaveBeenCalledTimes(2));
    expect(mockStart.mock.calls[1][0].json.version).toBe(4);
  });

  it('SCO-003 AC2: a lost answer shows its text at once; when the fresh list says the match is held by this device, it opens', async () => {
    mockGet.mockResolvedValueOnce(reply(list([table('t1', '1', [match()])])));
    // The fresh list is held back, so the test sees the lost-answer text before the match opens.
    let answer: (v: unknown) => void = () => undefined;
    mockGet.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    mockStart.mockRejectedValueOnce(new RpcNetworkError(false));
    renderList();
    await openSheetFor('Jozef Horváth');
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
    fireEvent.click(within(screen.getByRole('group')).getByText('Jozef Horváth'));
    fireEvent.click(screen.getByText('start.button'));
    expect(await screen.findByText('start.error_lost')).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
    await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThan(1));
    answer(reply(list([table('t1', '1', [match({ status: 'in_play', lock: 'own', refereeName: 'Dušan Hudák' })], 'in_play')])));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee/match/$id', params: { tournamentId: '', id: 'm1' } }));
  });

  it('SCO-003 AC2: a successful start opens the match at once, without waiting for the list to be fetched again', async () => {
    mockGet.mockResolvedValueOnce(reply(list([table('t1', '1', [match()])])));
    mockGet.mockImplementation(() => new Promise(() => undefined));
    mockStart.mockResolvedValueOnce({ ok: true });
    renderList();
    await openSheetFor('Jozef Horváth');
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
    fireEvent.click(within(screen.getByRole('group')).getByText('Jozef Horváth'));
    fireEvent.click(screen.getByText('start.button'));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee/match/$id', params: { tournamentId: '', id: 'm1' } }));
  });
});

describe('SCO-013 item 7 (#1443): the warning after a sign-in that discarded an earlier session\'s actions', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    resetSignOutOutbox();
  });
  afterEach(() => cleanup());

  it('SCO-013 AC7: the match list shows the warning once, announced; the next visit shows nothing', async () => {
    mockGet.mockResolvedValue(reply(list([table('t1', '1', [match()])])));
    noteDiscarded();
    renderList();
    expect((await screen.findByRole('alert')).textContent).toBe('header.signOutDiscarded');
    expect(peekDiscardedNotice()).toBe(false);
    cleanup();
    renderList();
    await screen.findByText(/Jozef Horváth/);
    expect(screen.queryByText('header.signOutDiscarded')).toBeNull();
  });
});
