// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { DivisionsScreen } from '../DivisionsScreen';

// Synthetic data only: Slovak sample names from docs/05-slovak.md and made-up division names.
interface FakeDivision { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string }
interface FakePlayer { id: string; name: string; age: number | null; sex: string | null; status: string; divisionId: string | null; divisionManual: boolean; phone: null; email: null }
interface Suggestion { assignments: Array<{ playerId: string; divisionId: string }>; counts: Array<{ divisionId: string; count: number }>; unplaced: string[]; flagged: string[]; fitsTwo?: string[] }
interface Refusal { status: number; code: string; field?: string }
interface Call { method: string; path: string; requestId: string; body?: unknown }
interface SplitState {
  divisions: FakeDivision[];
  players: FakePlayer[];
  suggestion: Suggestion;
  calls: Call[];
  /** The next accept is refused with this answer (the server stores nothing). */
  acceptRefusal?: Refusal;
  /** The next accept is lost before the server applies it (no answer). */
  dropNextAccept?: boolean;
  /** Players the server finds moved by hand when the accept arrives: they are skipped (DIV-002 AC3). */
  moveByHandBeforeAccept?: string[];
  /** The next accept is applied by the server, and its answer is lost. */
  applyThenLoseAccept?: boolean;
  /** Reads of the suggestion and the players answer 500 (the reload after a refusal fails). */
  failReads?: boolean;
  /** Reads of the divisions answer this status. */
  divisionsStatus?: number;
}

const DETI = 'd-deti';
const MUZI = 'd-muzi';
const ZENY = 'd-zeny';
const division = (id: string, name: string, minAge: number, maxAge: number, sexRule: FakeDivision['sexRule'], stage = 'pool'): FakeDivision => ({ id, name, minAge, maxAge, sexRule, stage });
const player = (id: string, name: string, age: number | null, sex: string | null, divisionId: string | null = null): FakePlayer => ({
  id,
  name,
  age,
  sex,
  status: 'active',
  divisionId,
  divisionManual: false,
  phone: null,
  email: null,
});
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function freshState(): SplitState {
  return {
    divisions: [division(DETI, 'Deti', 0, 17, 'any'), division(MUZI, 'Muži 18–35', 18, 35, 'male'), division(ZENY, 'Ženy', 18, 120, 'female')],
    players: [
      player('p-jozef', 'Jozef Horváth', 25, 'M'),
      player('p-dusan', 'Dušan Hudák', 30, 'M'),
      player('p-lubomir', 'Ľubomír Baláž', 22, 'M'),
      player('p-maria', 'Mária Kováčová', 40, 'F'),
      player('p-zuzana', 'Zuzana Lukáčová', null, 'F'),
      player('p-ivana', 'Ivana Mikulová', 15, 'F'),
    ],
    suggestion: {
      assignments: [
        { playerId: 'p-jozef', divisionId: MUZI },
        { playerId: 'p-dusan', divisionId: MUZI },
        { playerId: 'p-lubomir', divisionId: MUZI },
        { playerId: 'p-maria', divisionId: ZENY },
        { playerId: 'p-ivana', divisionId: DETI },
      ],
      counts: [
        { divisionId: DETI, count: 1 },
        { divisionId: MUZI, count: 3 },
        { divisionId: ZENY, count: 1 },
      ],
      unplaced: ['p-zuzana'],
      flagged: [DETI, ZENY],
    },
    calls: [],
  };
}

/** The server for the split card: the reads and the accept, answered from `state` the way the server answers. */
function fakeServer(state: SplitState) {
  const apply = (assignments: Array<{ playerId: string; divisionId: string; manual: boolean }>) => {
    const skippedManual: string[] = [];
    let assignedCount = 0;
    for (const id of state.moveByHandBeforeAccept ?? []) {
      const p = state.players.find((x) => x.id === id);
      if (p) p.divisionManual = true;
    }
    for (const item of assignments) {
      const p = state.players.find((x) => x.id === item.playerId);
      if (!p) return { status: 404, body: { code: 'NOT_FOUND' } };
      if (p.divisionManual) {
        skippedManual.push(p.id);
        continue;
      }
      p.divisionId = item.divisionId;
      p.divisionManual = item.manual;
      assignedCount += 1;
    }
    return { status: 200, body: { assignedCount, manualCount: 0, skippedManual, assignments: [] } };
  };
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    state.calls.push({ method, path: url.pathname, requestId: headers.get('X-Request-ID') ?? '', body });

    if (method === 'GET' && url.pathname === '/api/admin/divisions') {
      if (state.divisionsStatus) return reply(state.divisionsStatus, { code: 'INTERNAL_ERROR' });
      return reply(200, state.divisions.map((d) => ({ ...d, bestOfOverrides: {} })));
    }
    if (method === 'GET' && url.pathname === '/api/admin/players') {
      if (state.failReads) return reply(500, { code: 'INTERNAL_ERROR' });
      return reply(200, { players: state.players });
    }
    if (method === 'GET' && url.pathname === '/api/admin/divisions/suggestion') {
      if (state.failReads) return reply(500, { code: 'INTERNAL_ERROR' });
      return reply(200, state.suggestion);
    }

    if (method === 'POST' && url.pathname === '/api/admin/divisions/suggestion/accept') {
      const assignments = (body as { assignments: Array<{ playerId: string; divisionId: string; manual: boolean }> }).assignments;
      if (state.dropNextAccept) {
        state.dropNextAccept = false;
        throw new TypeError('Failed to fetch');
      }
      if (state.acceptRefusal) {
        const refusal = state.acceptRefusal;
        state.acceptRefusal = undefined;
        return reply(refusal.status, { code: refusal.code, field: refusal.field });
      }
      const result = apply(assignments);
      if (state.applyThenLoseAccept) {
        state.applyThenLoseAccept = false;
        throw new TypeError('Failed to fetch');
      }
      return reply(result.status, result.body);
    }
    throw new Error(`unexpected ${method} ${url.pathname}`);
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DivisionsScreen />
    </QueryClientProvider>,
  );
  return client;
}

const card = () => screen.findByRole('region', { name: 'Návrh rozdelenia' });
const openReview = async () => {
  fireEvent.click(await within(await card()).findByRole('button', { name: 'Zobraziť návrh a potvrdiť' }));
  return screen.findByRole('dialog');
};
const acceptCalls = (state: SplitState) => state.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/suggestion/accept'));
const suggestionReads = (state: SplitState) => state.calls.filter((c) => c.method === 'GET' && c.path === '/api/admin/divisions/suggestion').length;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DIV-002 AC1: the card says how many players the suggestion covers, the count per division and who is unplaced', () => {
  it('DIV-002 AC1: the summary counts every player of the suggestion with the plural form, and lists the division counts', async () => {
    fakeServer(freshState());
    renderScreen();
    const region = await card();
    expect(await within(region).findByText('Návrh pokrýva 6 hráčov.')).toBeInTheDocument();
    expect(within(region).getByText('Muži 18–35: 3')).toBeInTheDocument();
    expect(within(region).getByText('Deti: 1')).toBeInTheDocument();
  });

  it('DIV-002 AC1: an unplaced player is listed with the truthful reason (no age)', async () => {
    fakeServer(freshState());
    renderScreen();
    const region = await card();
    expect(await within(region).findByText('Zuzana Lukáčová: chýba vek')).toBeInTheDocument();
  });

  it('DIV-002 AC4: a division under 3 players after accepting is flagged with the advice to merge it', async () => {
    fakeServer(freshState());
    renderScreen();
    const region = await card();
    expect(await within(region).findByText(/Kategória Deti má po potvrdení málo hráčov \(1\)/)).toBeInTheDocument();
  });

  it('DIV-002 AC5: a player who fits two divisions is marked on their row of the review (#1114)', async () => {
    const state = freshState();
    state.suggestion = { ...state.suggestion, fitsTwo: ['p-dusan'] };
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    const marks = await within(dialog).findAllByText('Hodí sa do dvoch kategórií');
    expect(marks).toHaveLength(1);
    expect(marks[0]!.closest('li')).toHaveTextContent('Dušan Hudák');
  });

  it('DIV-002 AC1: when there is nothing to suggest the card says so quietly and shows no dead button', async () => {
    const state = freshState();
    state.players = state.players.map((p) => ({ ...p, divisionId: DETI }));
    state.suggestion = { assignments: [], counts: [{ divisionId: DETI, count: 0 }], unplaced: [], flagged: [DETI] };
    fakeServer(state);
    renderScreen();
    const region = await card();
    expect(await within(region).findByText('Všetci aktívni hráči už majú kategóriu: nie je čo navrhnúť.')).toBeInTheDocument();
    expect(within(region).queryByText('NÁVRH PRIPRAVENÝ')).toBeNull();
    expect(within(region).queryByRole('button', { name: 'Zobraziť návrh a potvrdiť' })).toBeNull();
  });
});

describe('DIV-002 AC2: the admin changes, leaves out or ignores; nothing is assigned before the accept', () => {
  it('DIV-002 AC2: opening, changing and ignoring the review sends no request to accept', async () => {
    const state = freshState();
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Kategória pre Dušan Hudák' }), { target: { value: DETI } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zavrieť bez zmeny' }));
    expect(acceptCalls(state)).toHaveLength(0);
    expect(state.players.find((p) => p.id === 'p-dusan')?.divisionId).toBeNull();
  });

  it('DIV-002 AC2: a changed choice and a left-out player are sent exactly as the review shows them', async () => {
    const state = freshState();
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Kategória pre Dušan Hudák' }), { target: { value: DETI } });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Kategória pre Ľubomír Baláž' }), { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    await waitFor(() => expect(acceptCalls(state)).toHaveLength(1));
    const sent = (acceptCalls(state)[0].body as { assignments: Array<{ playerId: string }> }).assignments;
    expect(sent.map((a) => a.playerId).sort()).toEqual(['p-dusan', 'p-ivana', 'p-jozef', 'p-maria']);
    expect(sent).toEqual(expect.arrayContaining([
        { playerId: 'p-jozef', divisionId: MUZI, manual: false },
        { playerId: 'p-dusan', divisionId: DETI, manual: true },
        { playerId: 'p-maria', divisionId: ZENY, manual: false },
        { playerId: 'p-ivana', divisionId: DETI, manual: false },
    ]));
  });

  it('DIV-002 AC2: after an accept the message says how many were assigned, moves the focus to it, and shows the counts as they now are', async () => {
    const state = freshState();
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    // Leave Ľubomír out: the suggestion counted him in Muži 18–35 (3), the accept leaves that division with 2.
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Kategória pre Ľubomír Baláž' }), { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    const message = await screen.findByText('Zaradení 4 hráči.');
    expect(message).toHaveAttribute('role', 'status');
    await waitFor(() => expect(message).toHaveFocus());
    const region = await card();
    const counts = await within(region).findByRole('list', { name: 'Počty hráčov podľa kategórií' });
    expect(within(counts).getByText('Muži 18–35: 2')).toBeInTheDocument();
    expect(within(counts).queryByText('Muži 18–35: 3')).toBeNull();
  });

  it('DIV-002 AC2: opening a new review takes the counts after the last accept away', async () => {
    fakeServer(freshState());
    renderScreen();
    const dialog = await openReview();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    await screen.findByText('Zaradených 5 hráčov.');
    const region = await card();
    await waitFor(() => expect(within(region).getByRole('list', { name: 'Počty hráčov podľa kategórií' })).toBeInTheDocument());
    fireEvent.click(await within(region).findByRole('button', { name: 'Zobraziť návrh a potvrdiť' }));
    await screen.findByRole('dialog');
    expect(within(region).queryByRole('list', { name: 'Počty hráčov podľa kategórií' })).toBeNull();
  });
});

describe('DIV-002 AC3: a player moved by hand is skipped and the admin is told how many', () => {
  it('DIV-002 AC3: the message says how many were skipped and never overwrites the manual move', async () => {
    const state = freshState();
    state.moveByHandBeforeAccept = ['p-jozef'];
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    expect(await screen.findByText('Zaradení 4 hráči. 1 ručne presunutý hráč ostal nezmenený.')).toBeInTheDocument();
    expect(state.players.find((p) => p.id === 'p-jozef')?.divisionId).toBeNull();
  });
});

describe('DIV-002 AC2-3: every refusal has its own Slovak text with the next step, and the list is read again', () => {
  it('DIV-002 AC2: a division started meanwhile (409 MATCH_LOCKED) says so and the suggestion is read again', async () => {
    const state = freshState();
    state.acceptRefusal = { status: 409, code: 'MATCH_LOCKED' };
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    const reads = suggestionReads(state);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    expect(await within(dialog).findByText(/Kategória medzitým začala, takže návrh sa zmenil/)).toBeInTheDocument();
    await waitFor(() => expect(suggestionReads(state)).toBeGreaterThan(reads));
  });

  it('DIV-002 AC2: a player or division that is gone (404) says so and the suggestion is read again', async () => {
    const state = freshState();
    state.acceptRefusal = { status: 404, code: 'NOT_FOUND' };
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    const reads = suggestionReads(state);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    expect(await within(dialog).findByText(/Hráč alebo kategória už neexistuje/)).toBeInTheDocument();
    await waitFor(() => expect(suggestionReads(state)).toBeGreaterThan(reads));
  });

  it('DIV-002 AC3: a player withdrawn meanwhile (400 on assignments) says so and the suggestion is read again', async () => {
    const state = freshState();
    state.acceptRefusal = { status: 400, code: 'VALIDATION_ERROR', field: 'assignments' };
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    const reads = suggestionReads(state);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    expect(await within(dialog).findByText(/Hráč bol medzitým odhlásený/)).toBeInTheDocument();
    await waitFor(() => expect(suggestionReads(state)).toBeGreaterThan(reads));
  });

  it('DIV-002 AC2: an ended session says so and asks for the sign-in', async () => {
    const state = freshState();
    state.acceptRefusal = { status: 401, code: 'UNAUTHORIZED' };
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    expect(await within(dialog).findByText('Relácia skončila. Prihláste sa znova a potom návrh potvrďte.')).toBeInTheDocument();
  });

  it('DIV-002 AC2: a lost answer says it is not known whether the split was stored, and the same request is sent again with the same id', async () => {
    const state = freshState();
    state.dropNextAccept = true;
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    expect(await within(dialog).findByText(/Odpoveď neprišla/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    await waitFor(() => expect(acceptCalls(state)).toHaveLength(2));
    const [first, second] = acceptCalls(state);
    expect(second.requestId).toBe(first.requestId);
    expect(await screen.findByText('Zaradených 5 hráčov.')).toBeInTheDocument();
  });

  it('DIV-002 AC2: any other refusal shows the server code as its text and the suggestion is read again', async () => {
    const state = freshState();
    state.acceptRefusal = { status: 500, code: 'INTERNAL_ERROR' };
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    const reads = suggestionReads(state);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    await waitFor(() => expect(suggestionReads(state)).toBeGreaterThan(reads));
  });
});

describe('DIV-002 AC2: the review is what the admin saw; edits survive a background refetch, and a change of the data blocks the accept', () => {
  it('DIV-002 AC2: an edit survives a background refetch that brings no change', async () => {
    const state = freshState();
    fakeServer(state);
    const client = renderScreen();
    const dialog = await openReview();
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Kategória pre Dušan Hudák' }), { target: { value: DETI } });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['admin', 'divisions'] });
    });
    expect(within(dialog).getByRole('combobox', { name: 'Kategória pre Dušan Hudák' })).toHaveValue(DETI);
  });

  it('DIV-002 AC2: when a division started while the review is open, the review is stale: accept is blocked until it is read again', async () => {
    const state = freshState();
    fakeServer(state);
    const client = renderScreen();
    const dialog = await openReview();
    state.divisions = state.divisions.map((d) => (d.id === MUZI ? { ...d, stage: 'started' } : d));
    // The server no longer suggests the started division (its counts list leaves it out).
    state.suggestion = { ...state.suggestion, counts: state.suggestion.counts.filter((c) => c.divisionId !== MUZI) };
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['admin', 'divisions'] });
    });
    expect(await within(dialog).findByText(/Návrh sa medzitým zmenil/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Obnoviť návrh' }));
    expect(await within(dialog).findByRole('status')).toHaveTextContent('Návrh je obnovený');
    expect(within(dialog).queryByText(/Návrh sa medzitým zmenil/)).toBeNull();
  });

  it('DIV-002 AC2: a double click sends one accept only', async () => {
    const state = freshState();
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    const accept = within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' });
    fireEvent.click(accept);
    fireEvent.click(accept);
    expect(await screen.findByText('Zaradených 5 hráčov.')).toBeInTheDocument();
    expect(acceptCalls(state)).toHaveLength(1);
  });
});

describe('DIV-002 AC2-3: a lost answer and a failed reload say only what is known', () => {
  it('DIV-002 AC2: a lost answer that the server did store closes the review and says the split was stored', async () => {
    const state = freshState();
    state.applyThenLoseAccept = true;
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    expect(await screen.findByText('Návrh bol uložený: zaradených 5 hráčov.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(acceptCalls(state)).toHaveLength(1);
    expect(state.players.find((p) => p.id === 'p-jozef')?.divisionId).toBe(MUZI);
  });

  it('DIV-002 AC2: a lost answer that the server did not store says the list was read again', async () => {
    const state = freshState();
    state.dropNextAccept = true;
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    expect(await within(dialog).findByText(/Odpoveď neprišla.*Zoznam sa znovu načítal\./)).toBeInTheDocument();
    expect(state.players.every((p) => p.divisionId === null)).toBe(true);
  });

  it('DIV-002 AC2: a refusal whose reload fails does not claim the list was read again', async () => {
    const state = freshState();
    state.acceptRefusal = { status: 409, code: 'MATCH_LOCKED' };
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    state.failReads = true;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    expect(await within(dialog).findByText(/Kategória medzitým začala/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Zoznam sa nepodarilo načítať/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Zoznam sa znovu načítal/)).toBeNull();
  });
});

describe('DIV-002 AC2: edits survive a background refetch with changed data; focus is never lost', () => {
  it('DIV-002 AC2: an edit survives a refetch that brings an unrelated waiting player, and the review is not called stale', async () => {
    const state = freshState();
    fakeServer(state);
    const client = renderScreen();
    const dialog = await openReview();
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Kategória pre Dušan Hudák' }), { target: { value: DETI } });
    state.players = [
      ...state.players,
      { id: 'p-waiting', name: 'Peter Mäsiar', age: 20, sex: 'M', status: 'waitlist', divisionId: null, divisionManual: false, phone: null, email: null },
    ];
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['admin', 'divisions'] });
    });
    expect(within(dialog).getByRole('combobox', { name: 'Kategória pre Dušan Hudák' })).toHaveValue(DETI);
    expect(within(dialog).queryByText(/Návrh sa medzitým zmenil/)).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' })).toBeEnabled();
  });

  it('DIV-002 AC2: after a refusal the focus is on the safe default in the dialog', async () => {
    const state = freshState();
    state.acceptRefusal = { status: 409, code: 'MATCH_LOCKED' };
    fakeServer(state);
    renderScreen();
    const dialog = await openReview();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť zaradenie' }));
    await within(dialog).findByText(/Kategória medzitým začala/);
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Zavrieť bez zmeny' })).toHaveFocus());
  });

  it('DIV-002 AC2: when the review turns stale the focus goes to its refresh, and after the refresh to the safe default', async () => {
    const state = freshState();
    fakeServer(state);
    const client = renderScreen();
    const dialog = await openReview();
    state.divisions = state.divisions.map((d) => (d.id === MUZI ? { ...d, stage: 'started' } : d));
    state.suggestion = { ...state.suggestion, counts: state.suggestion.counts.filter((c) => c.divisionId !== MUZI) };
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['admin', 'divisions'] });
    });
    const refresh = await within(dialog).findByRole('button', { name: 'Obnoviť návrh' });
    await waitFor(() => expect(refresh).toHaveFocus());
    fireEvent.click(refresh);
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Zavrieť bez zmeny' })).toHaveFocus());
  });
});

describe('DIV-002 AC1: the card states only what is true', () => {
  it('DIV-002 AC1: a failed divisions read shows the error with a retry, not the loading text', async () => {
    const state = freshState();
    state.divisionsStatus = 500;
    fakeServer(state);
    renderScreen();
    const region = await card();
    expect(await within(region).findByText('Návrh sa nepodarilo načítať.')).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: 'Obnoviť návrh' })).toBeInTheDocument();
    expect(within(region).queryByText('Načítava sa návrh…')).toBeNull();
  });

  it('DIV-002 AC1: with only waiting players the card says nobody waits, and shows no pill', async () => {
    const state = freshState();
    state.players = state.players.map((p) => ({ ...p, status: 'waitlist' }));
    state.suggestion = { assignments: [], counts: [{ divisionId: DETI, count: 0 }], unplaced: [], flagged: [] };
    fakeServer(state);
    renderScreen();
    const region = await card();
    expect(await within(region).findByText('Na zaradenie teraz nečakajú žiadni aktívni hráči.')).toBeInTheDocument();
    expect(within(region).queryByText('NÁVRH PRIPRAVENÝ')).toBeNull();
  });
});
