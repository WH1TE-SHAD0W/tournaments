// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { GroupsScreen } from '../GroupsScreen';
import type { BoardGroup } from '../groups-model';

interface Call {
  method: string;
  url: string;
  body?: unknown;
  requestId: string | null;
}

// Synthetic names from docs/05-slovak.md; no real player data.
const member = (playerId: string, name: string, position: number) => ({ playerId, name, position, pinned: false, preAssigned: false });

/** Division Muži (div-a): groups A and B are locked. */
const lockedBoard = (): BoardGroup[] => [
  { id: 'g-1', name: 'Skupina A', locked: true, pinned: false, members: [member('p-peter', 'Peter Novák', 1), member('p-jozef', 'Jozef Horváth', 2), member('p-maria', 'Mária Kováčová', 3)] },
  { id: 'g-2', name: 'Skupina B', locked: true, pinned: false, members: [member('p-martin', 'Martin Tóth', 1), member('p-lucia', 'Lucia Hudecová', 2), member('p-tomas', 'Tomáš Blaho', 3)] },
];

/** Division Muži (div-a) with an open group C next to the locked A, for the staged-change test. */
const openBoard = (): BoardGroup[] => [
  { id: 'g-1', name: 'Skupina A', locked: false, pinned: false, members: [member('p-peter', 'Peter Novák', 1), member('p-jozef', 'Jozef Horváth', 2)] },
  { id: 'g-2', name: 'Skupina B', locked: false, pinned: false, members: [member('p-martin', 'Martin Tóth', 1)] },
  { id: 'g-3', name: 'Skupina C', locked: true, pinned: false, members: [member('p-lucia', 'Lucia Hudecová', 1), member('p-tomas', 'Tomáš Blaho', 2), member('p-maria', 'Mária Kováčová', 3)] },
];

/** Division Ženy (div-b) with one locked group D, for the cross-division tests. */
const womenLocked = (): BoardGroup[] => [
  { id: 'g-9', name: 'Skupina D', locked: true, pinned: false, members: [member('p-eva', 'Eva Mrázová', 1), member('p-zuzana', 'Zuzana Kollárová', 2)] },
];

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * A fake of the admin divisions routes. `moveAnswers` gives the next answers of `POST move-players` in order; `groupsFail`
 * makes the groups read of the board fail with a server error; `others` gives the groups of further divisions (by id).
 */
function fakeServer(
  options: {
    groups?: BoardGroup[];
    divisions?: Array<{ id: string; name: string; stage?: string; pool?: string }>;
    others?: Record<string, BoardGroup[]>;
    moveAnswers?: Array<() => Response>;
    groupsFail?: boolean;
    /** Makes the groups read of every other division fail. */
    othersFail?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const state = { groups: options.groups ?? lockedBoard() };
  const divisions = options.divisions ?? [{ id: 'div-a', name: 'Muži' }];
  const byDivision: Record<string, BoardGroup[]> = { 'div-a': state.groups, ...(options.others ?? {}) };
  const moveAnswers = [...(options.moveAnswers ?? [])];
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const requestId = new Headers(init?.headers).get('X-Request-ID');
    calls.push({ method, url, body, requestId });
    const path = url.split('?')[0];
    if (method === 'GET' && path.endsWith('/api/admin/divisions')) return json(200, divisions);
    const groupsOf = path.match(/\/api\/admin\/divisions\/([^/]+)\/groups$/);
    if (method === 'GET' && groupsOf) {
      const id = groupsOf[1];
      if (id === 'div-a' && options.groupsFail) return json(500, { code: 'INTERNAL_ERROR' });
      if (id !== 'div-a' && options.othersFail) return json(500, { code: 'INTERNAL_ERROR' });
      return json(200, byDivision[id] ?? []);
    }
    if (method === 'GET' && path.endsWith('/api/admin/players')) return json(200, { players: [] });
    if (method === 'POST' && path.endsWith('/api/admin/divisions/move-players')) {
      const answer = moveAnswers.shift();
      if (answer) return answer();
      return json(200, { movedCount: 1 });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', mock);
  return { calls, state };
}

function renderScreen() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GroupsScreen />
    </QueryClientProvider>,
  );
}

const movePosts = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/move-players'));
const lockedPanel = () => screen.findByRole('region', { name: 'Presun hráča zo zamknutej skupiny' });

/** Picks a player and a target in the locked-move panel and presses its open button; resolves with the dialog. */
async function pickAndOpen(player: string, target: string) {
  const panel = await lockedPanel();
  const form = within(panel).getByRole('form', { name: 'Presun hráča zo zamknutej skupiny' });
  fireEvent.change(within(form).getByLabelText('Hráč zo zamknutej skupiny'), { target: { value: player } });
  fireEvent.change(within(form).getByLabelText('Cieľ presunu'), { target: { value: target } });
  fireEvent.click(within(form).getByRole('button', { name: 'Pokračovať k presunu' }));
  return screen.findByRole('dialog');
}

describe('DIV-003 AC2: a player who has not played moves out of a locked group', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('DIV-003 AC2: the confirmation says the unplayed matches are deleted and new ones made, then one move is sent', async () => {
    const { calls } = fakeServer();
    renderScreen();
    const dialog = await pickAndOpen('p-peter', 'g:g-2');
    expect(within(dialog).getByText('Peter Novák sa presunie zo skupiny Skupina A do skupiny Skupina B v kategórii Muži.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Jeho nezahrané zápasy v skupine Skupina A sa zmažú/)).toBeInTheDocument();
    expect(movePosts(calls)).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Presunúť hráča' }));
    await waitFor(() => expect(movePosts(calls)).toHaveLength(1));
    expect(movePosts(calls)[0].body).toEqual({ playerIds: ['p-peter'], targetDivisionId: 'div-a', targetGroupId: 'g-2' });
    expect(await screen.findByText('Hráč je presunutý. Jeho zápasy sú teraz v novej skupine.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('DIV-003 AC2: a move to a locked group of another division sends both ids, and names the division and group', async () => {
    const { calls } = fakeServer({
      divisions: [
        { id: 'div-a', name: 'Muži' },
        { id: 'div-b', name: 'Ženy' },
      ],
      others: { 'div-b': womenLocked() },
    });
    renderScreen();
    const dialog = await pickAndOpen('p-peter', 'g:g-9');
    expect(within(dialog).getByText('Peter Novák sa presunie zo skupiny Skupina A do skupiny Skupina D v kategórii Ženy.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Jeho nezahrané zápasy v skupine Skupina A sa zmažú/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Presunúť hráča' }));
    await waitFor(() => expect(movePosts(calls)).toHaveLength(1));
    expect(movePosts(calls)[0].body).toEqual({ playerIds: ['p-peter'], targetDivisionId: 'div-b', targetGroupId: 'g-9' });
  });

  it('DIV-003 AC2: a move to a division whose groups are not locked sends no group id, and says the player joins without a group', async () => {
    const { calls } = fakeServer({
      divisions: [
        { id: 'div-a', name: 'Muži' },
        { id: 'div-b', name: 'Ženy' },
      ],
      others: { 'div-b': [] },
    });
    renderScreen();
    const panel = await lockedPanel();
    const form = within(panel).getByRole('form', { name: 'Presun hráča zo zamknutej skupiny' });
    fireEvent.change(within(form).getByLabelText('Hráč zo zamknutej skupiny'), { target: { value: 'p-peter' } });
    const targetSelect = within(form).getByLabelText('Cieľ presunu');
    expect(within(targetSelect).getByRole('option', { name: 'Bez skupiny' })).toBeInTheDocument();
    fireEvent.change(targetSelect, { target: { value: 'd:div-b' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Pokračovať k presunu' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Peter Novák sa presunie zo skupiny Skupina A do kategórie Ženy bez skupiny.')).toBeInTheDocument();
    expect(within(dialog).getByText('Jeho nezahrané zápasy sa zmažú a hráč sa zaradí do kategórie Ženy bez skupiny.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Presunúť hráča' }));
    await waitFor(() => expect(movePosts(calls)).toHaveLength(1));
    expect(movePosts(calls)[0].body).toEqual({ playerIds: ['p-peter'], targetDivisionId: 'div-b' });
  });

  it('DIV-014 AC3: a division whose matches have not begun offers its groups, never the division alone, and promises no matches yet', async () => {
    const { calls } = fakeServer({
      divisions: [
        { id: 'div-a', name: 'Muži', stage: 'group_stage' },
        { id: 'div-b', name: 'Ženy', stage: 'started' },
      ],
      others: { 'div-b': womenLocked().map((g) => ({ ...g, locked: false })) },
    });
    renderScreen();
    const target = within(await lockedPanel()).getByLabelText('Cieľ presunu');
    await waitFor(() => expect(within(target).getByRole('option', { name: 'Skupina D' })).toBeInTheDocument());
    expect(within(target).queryByRole('option', { name: 'Bez skupiny' })).not.toBeInTheDocument();
    const dialog = await pickAndOpen('p-peter', 'g:g-9');
    expect(dialog).toHaveTextContent('Zápasy v kategórii Ženy ešte nezačali; nové vzniknú, keď ich spustíte.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Presunúť hráča' }));
    await waitFor(() => expect(movePosts(calls)).toHaveLength(1));
    expect(movePosts(calls)[0].body).toEqual({ playerIds: ['p-peter'], targetDivisionId: 'div-b', targetGroupId: 'g-9' });
    expect(await screen.findByText('Hráč je presunutý.')).toBeInTheDocument();
  });

  it('DIV-014 AC3: a division that started meanwhile refuses the move, and the panel then offers its groups', async () => {
    const divisions = [
      { id: 'div-a', name: 'Muži', stage: 'group_stage' },
      { id: 'div-b', name: 'Ženy', stage: 'pool' },
    ];
    const others: Record<string, BoardGroup[]> = { 'div-b': [] };
    fakeServer({
      divisions,
      others,
      moveAnswers: [() => json(400, { code: 'VALIDATION_ERROR', field: 'targetGroupId' })],
    });
    renderScreen();
    const target = within(await lockedPanel()).getByLabelText('Cieľ presunu');
    await waitFor(() => expect(within(target).getByRole('option', { name: 'Bez skupiny' })).toBeInTheDocument());
    const dialog = await pickAndOpen('p-peter', 'd:div-b');
    // The other organiser starts the division now.
    divisions[1].stage = 'started';
    others['div-b'].push(...womenLocked().map((g) => ({ ...g, locked: false })));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Presunúť hráča' }));
    expect(await screen.findByText('Vybraný cieľ sa medzitým zmenil. Vyberte cieľ znova.')).toBeInTheDocument();
    await waitFor(() => expect(within(target).getByRole('option', { name: 'Skupina D' })).toBeInTheDocument());
    expect(within(target).queryByRole('option', { name: 'Bez skupiny' })).not.toBeInTheDocument();
  });

  it('DIV-003 AC2: when the groups of another division fail to load, its targets are left out and a hint says so', async () => {
    fakeServer({
      divisions: [
        { id: 'div-a', name: 'Muži' },
        { id: 'div-b', name: 'Ženy' },
      ],
      others: { 'div-b': womenLocked() },
      othersFail: true,
    });
    renderScreen();
    const panel = await lockedPanel();
    expect(await within(panel).findByText('Niektoré kategórie sa nepodarilo načítať, preto nie sú medzi cieľmi.')).toBeInTheDocument();
    const form = within(panel).getByRole('form', { name: 'Presun hráča zo zamknutej skupiny' });
    fireEvent.change(within(form).getByLabelText('Hráč zo zamknutej skupiny'), { target: { value: 'p-peter' } });
    const targetSelect = within(form).getByLabelText('Cieľ presunu');
    expect(within(targetSelect).getByRole('option', { name: 'Skupina B' })).toBeInTheDocument();
    expect(within(targetSelect).queryByRole('option', { name: 'Skupina D' })).toBeNull();
  });

  it('DIV-015 AC7: a move the server refuses for the pool says to change the player\'s state first', async () => {
    fakeServer({ moveAnswers: [() => json(409, { code: 'INVALID_STATE', field: 'pool' })] });
    renderScreen();
    const dialog = await pickAndOpen('p-peter', 'g:g-2');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Presunúť hráča' }));
    expect(await screen.findByText('Hráč patrí do druhej skupiny hráčov (Bežní / SSTZ). Najprv mu zmeňte stav v zozname hráčov.')).toBeInTheDocument();
  });

  it('DIV-015 AC7: the targets are only categories of the player\'s own pool', async () => {
    const { calls } = fakeServer({ divisions: [{ id: 'div-a', name: 'Muži' }, { id: 'div-s', name: 'Muži', pool: 'sstz' }] });
    renderScreen();
    const target = within(await lockedPanel()).getByLabelText('Cieľ presunu');
    expect(within(target).getByRole('option', { name: 'Skupina B' })).toBeInTheDocument();
    expect(within(target).queryByRole('group', { name: 'SSTZ · Muži' })).toBeNull();
    // The other pool's category is not even read.
    expect(calls.some((c) => c.url.includes('/divisions/div-s/'))).toBe(false);
  });

  it('DIV-003 AC2: cancelling the confirmation sends nothing', async () => {
    const { calls } = fakeServer();
    renderScreen();
    const dialog = await pickAndOpen('p-peter', 'g:g-2');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(movePosts(calls)).toHaveLength(0);
  });

  it('DIV-003 AC2: a refused move (the player has played) shows the server reason and keeps the choices', async () => {
    const { calls } = fakeServer({ moveAnswers: [() => json(409, { code: 'MATCH_LOCKED', field: 'playerId' })] });
    renderScreen();
    const dialog = await pickAndOpen('p-peter', 'g:g-2');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Presunúť hráča' }));
    expect(await screen.findByText('Hráč už odohral alebo začal zápas, preto sa nedá presunúť.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(movePosts(calls)).toHaveLength(1);
    const panel = await lockedPanel();
    expect(within(panel).getByLabelText('Hráč zo zamknutej skupiny')).toHaveValue('p-peter');
    expect(within(panel).getByLabelText('Cieľ presunu')).toHaveValue('g:g-2');
  });

  it.each([
    ['the source group would drop below two', 409, 'INVALID_STATE', 'groupSize', 'Skupina, z ktorej by hráč odišiel, by mala menej ako dvoch hráčov.'],
    ['the player is not present', 409, 'INVALID_STATE', 'arrived', 'Hráč nie je prítomný, preto sa nedá presunúť do začatej kategórie. Najprv ho označte ako prítomného v zozname hráčov.'],
    ['the player is not active', 400, 'VALIDATION_ERROR', 'playerId', 'Presunúť sa dá iba aktívny hráč.'],
    ['the target division has left the group stage', 409, 'MATCH_LOCKED', 'targetGroupId', 'Cieľová kategória už nie je v skupinovej fáze, preto sa do nej hráč nedá presunúť.'],
    ['the target group is not locked', 400, 'VALIDATION_ERROR', 'targetGroupId', 'Vybraný cieľ sa medzitým zmenil. Vyberte cieľ znova.'],
  ])('DIV-003 AC2: a refusal because %s shows its translated reason', async (_name, status, code, field, text) => {
    fakeServer({ moveAnswers: [() => json(status, { code, field })] });
    renderScreen();
    const dialog = await pickAndOpen('p-jozef', 'g:g-2');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Presunúť hráča' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('DIV-003 AC2: a lost answer keeps the confirmation open, and the retry sends the same request id', async () => {
    const { calls } = fakeServer({ moveAnswers: [() => json(520, { code: 'INTERNAL_ERROR' }), () => json(200, { movedCount: 1 })] });
    renderScreen();
    const dialog = await pickAndOpen('p-peter', 'g:g-2');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Presunúť hráča' }));
    expect(await within(dialog).findByText('Od servera neprišla odpoveď, takže nevieme, či sa zmena uložila. Skontrolujte skupiny a v prípade potreby ich obnovte.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Skúsiť znova' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const sent = movePosts(calls);
    expect(sent).toHaveLength(2);
    expect(sent[0].requestId).toBeTruthy();
    expect(sent[1].requestId).toBe(sent[0].requestId);
    expect(sent[1].body).toEqual(sent[0].body);
  });

  it('DIV-003 AC2: the control waits while staged changes are unsaved', async () => {
    fakeServer({ groups: openBoard() });
    renderScreen();
    const panel = await lockedPanel();
    // Stage an ordinary move of Jozef from Skupina A into Skupina B (both open): the locked control must now wait.
    const moveForm = screen.getByRole('form', { name: 'Presunúť hráča' });
    fireEvent.change(within(moveForm).getByLabelText('Hráč na presun'), { target: { value: 'p-jozef' } });
    fireEvent.change(within(moveForm).getByLabelText('Cieľová skupina'), { target: { value: 'g-2' } });
    fireEvent.click(within(moveForm).getByRole('button', { name: 'Presunúť' }));
    expect(await screen.findByTestId('groups-preview')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Pokračovať k presunu' })).toBeDisabled();
    expect(within(panel).getByLabelText('Hráč zo zamknutej skupiny')).toBeDisabled();
  });

  it('DIV-003 AC2: a failed groups read shows the error and no locked-move control on empty data', async () => {
    fakeServer({ groupsFail: true });
    renderScreen();
    expect(await screen.findByText('Skupiny sa nepodarilo načítať')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Presun hráča zo zamknutej skupiny' })).toBeNull();
  });
});
