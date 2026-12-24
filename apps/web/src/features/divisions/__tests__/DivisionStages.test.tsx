// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { DivisionsScreen } from '../DivisionsScreen';

// Synthetic data only: division names are made up for this test, players are not needed for the stage moves.
interface FakeDivision { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string }
interface Refusal { status: number; code: string; field?: string }
interface Call { method: string; path: string; requestId: string }
interface StageState {
  divisions: FakeDivision[];
  calls: Call[];
  listReads: number;
  /** Refuses the next start or lock with this answer (the division does not move). */
  startRefusal?: Refusal;
  lockRefusal?: Refusal;
  /** The first start is applied by the server, and its answer is lost. */
  applyThenLoseFirstStart?: boolean;
  /** The first start is lost before the server applies it: no answer, the division stays in pool. */
  dropFirstStart?: boolean;
  /** The reply of a start carries this uneven-groups warning. */
  unevenWarning?: string;
  matchesCount?: number;
  /** A start waits for this before it answers (another division's move in flight). */
  holdStart?: Promise<unknown>;
  /** The groups of the division with their player counts (DIV-008 AC1: the lock confirmation reads them). */
  groups?: Array<{ name: string; players: number }>;
  /** The next group-size read waits for this (a slow read of a second opening). */
  holdGroups?: Promise<unknown>;
  /** Every group-size read fails with a 500 (a failed read). */
  failGroups?: boolean;
  /** DIV-004 item 3: the count `group-sizes` answers for a start (the server's start set). */
  startCount?: number;
  /** DIV-004 item 6: the players `group-sizes` says the start leaves out. */
  /** The `group-sizes` read fails; the dialog then goes by the players list. */
  failSizes?: boolean;
  players?: Array<Record<string, unknown>>;
  absent?: Array<{ id: string; name: string; nickname: string | null }>;
}

const division = (id: string, name: string, stage: string): FakeDivision => ({ id, name, minAge: 18, maxAge: 35, sexRule: 'any', stage });
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeServer(state: StageState) {
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const headers = new Headers(init?.headers);
    state.calls.push({ method, path: url.pathname, requestId: headers.get('X-Request-ID') ?? '' });

    if (method === 'GET' && url.pathname === '/api/admin/divisions') {
      state.listReads += 1;
      return reply(200, state.divisions.map((d) => ({ ...d, bestOfOverrides: {} })));
    }
    if (method === 'GET' && url.pathname === '/api/admin/players') return reply(200, { players: state.players ?? [] });

    const sizesRead = /^\/api\/admin\/divisions\/([^/]+)\/group-sizes$/.exec(url.pathname);
    if (method === 'GET' && sizesRead && state.failSizes) return reply(500, { code: 'INTERNAL_ERROR' });
    if (method === 'GET' && sizesRead) return reply(200, { playerCount: state.startCount ?? 4, groupCount: 1, sizes: [state.startCount ?? 4], absent: state.absent ?? [] });

    const groupsRead = /^\/api\/admin\/divisions\/([^/]+)\/groups$/.exec(url.pathname);
    if (method === 'GET' && groupsRead) {
      if (state.holdGroups) await state.holdGroups;
      if (state.failGroups) return reply(500, { code: 'INTERNAL_ERROR' });
      const sizes = state.groups ?? [{ name: 'Skupina 1', players: 4 }];
      return reply(200, sizes.map((g, i) => ({ id: `g-${i}`, name: g.name, locked: false, pinned: false, members: Array.from({ length: g.players }, (_, j) => ({ playerId: `p-${i}-${j}`, name: `Hráč ${j + 1}`, position: j + 1, pinned: false, preAssigned: false })) })));
    }

    const move = /^\/api\/admin\/divisions\/([^/]+)\/(start|lock)$/.exec(url.pathname);
    if (method === 'POST' && move) {
      const found = state.divisions.find((d) => d.id === move[1]);
      if (!found) return reply(404, { code: 'NOT_FOUND' });
      if (move[2] === 'start') {
        if (state.holdStart) await state.holdStart;
        if (state.applyThenLoseFirstStart) {
          state.applyThenLoseFirstStart = false;
          found.stage = 'started';
          throw new TypeError('Failed to fetch');
        }
        if (state.dropFirstStart) {
          state.dropFirstStart = false;
          throw new TypeError('Failed to fetch');
        }
        if (state.startRefusal) return reply(state.startRefusal.status, { code: state.startRefusal.code, field: state.startRefusal.field });
        if (found.stage !== 'pool') return reply(409, { code: 'MATCH_LOCKED' });
        found.stage = 'started';
        return reply(200, { division: { ...found, bestOfOverrides: {} }, groups: [], memberships: [], unevenWarning: state.unevenWarning, lockedSummary: { groupsLocked: false, registrationClosed: false, startTimeRecorded: true } });
      }
      if (state.lockRefusal) return reply(state.lockRefusal.status, { code: state.lockRefusal.code, field: state.lockRefusal.field });
      if (found.stage !== 'started') return reply(409, { code: 'MATCH_LOCKED' });
      found.stage = 'group_stage';
      return reply(200, { groups: [], matchesCount: state.matchesCount ?? 0 });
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

const exactName = (wanted: string) => (accessible: string) => accessible === wanted;
const region = (name: string) => screen.findByRole('region', { name: exactName(name) });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The start confirmation, once the real count is read: the dialog keeps Confirm off until then (DIV-004 item 3). */
async function startConfirm(): Promise<HTMLElement> {
  const button = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Spustiť kategóriu' });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}

/** The lock confirmation, once the group sizes are read: the dialog keeps Confirm off until then (DIV-008 AC1). */
async function lockConfirm(): Promise<HTMLElement> {
  const button = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Začať zápasy' });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}

describe('DIV-004 AC1: the stage of each division and its one next move', () => {
  it('DIV-004 AC1: a pool division shows its stage among the five and the start button', async () => {
    fakeServer({ divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0 });
    renderScreen();
    const deti = await region('Deti');
    const current = within(deti).getByText('Prihlasovanie');
    expect(current).toHaveAttribute('aria-current', 'step');
    expect(within(deti).getByText('Skupinová fáza')).not.toHaveAttribute('aria-current');
    expect(within(deti).getByRole('button', { name: 'Spustiť kategóriu' })).toBeEnabled();
  });

  it('DIV-004 AC1, DIV-008 (#1234 AC1): a started division offers "Začať zápasy v skupinách"; the dialog leads with the matches that start and still says the groups then freeze; the stage route is not used for it', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'started')], calls: [], listReads: 0 };
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Začať zápasy v skupinách' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Začať zápasy v skupinách kategórie Deti?');
    expect(within(dialog).getByRole('button', { name: 'Začať zápasy' })).toBeInTheDocument();
    const lines = within(dialog).getAllByRole('listitem').map((li) => li.textContent ?? '');
    const matches = lines.indexOf('Pre každú skupinu s aspoň dvoma hráčmi sa vytvoria zápasy podľa Bergerovho rozpisu.');
    const queues = lines.indexOf('Zápasy sa zaradia do radov stolov a prvé zápasy na voľných stoloch sa vyvolajú; ostatné nasledujú postupne.');
    const freeze = lines.indexOf('Potom sa skupiny zamknú: hráčov už nebude možné vymieňať ani pripínať. Presunúť sa dá len hráč, ktorý ešte nehral.');
    expect(matches).toBeGreaterThanOrEqual(0);
    expect(queues).toBeGreaterThan(matches);
    expect(freeze).toBeGreaterThan(queues);
    expect(state.calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
  });

  it('DIV-004 AC1: group_stage shows the bracket step disabled, with the line that the bracket comes first', async () => {
    fakeServer({ divisions: [division('d-deti', 'Deti', 'group_stage')], calls: [], listReads: 0 });
    renderScreen();
    const deti = await region('Deti');
    expect(within(deti).getByRole('button', { name: 'Ďalší krok: play-off' })).toBeDisabled();
    expect(within(deti).getByText('Najprv treba rozpis play-off. Ten zatiaľ aplikácia nemá, preto kategória do ďalšej fázy neprejde.')).toBeInTheDocument();
  });
});

describe('DIV-004 AC2: each move opens a confirmation that lists what it locks, and sends nothing before it is confirmed', () => {
  it('DIV-004 AC2, AC3: the start dialog lists the draw, the start time and that the stage never goes back, and never that registration closes', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0 };
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Spustiť kategóriu' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Skupiny sa vygenerujú/)).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(/uzavrie|uzavretá|prihlasovanie/);
    expect(within(dialog).getByText('Zapíše sa čas začatia kategórie.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Kategória prejde do ďalšej fázy a späť sa nevráti/)).toBeInTheDocument();
    expect(within(dialog).getByText('Formát zápasov (počet setov) tejto kategórie sa už nedá zmeniť.')).toBeInTheDocument();
    expect(state.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    // The focus starts on the safe default, Cancel.
    expect(within(dialog).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
  });

  it('DIV-004 AC3: the start dialog shows the real count the start takes (the server\'s group-sizes count) before Confirm is enabled', async () => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0, startCount: 18, holdGroups: hold };
    fakeServer(state);
    renderScreen();
    fireEvent.click(within(await region('Deti')).getByRole('button', { name: 'Spustiť kategóriu' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(state.calls.some((c) => c.path.endsWith('/group-sizes'))).toBe(true));
    release();
    expect(await within(dialog).findByText('Spustenie rozdelí 18 hráčov do skupín.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Spustiť kategóriu' })).toBeEnabled();
    expect(dialog).not.toHaveTextContent(/uzavrie prihlasovanie/);
  });

  it('DIV-004 AC6 (#1478): the start dialog says how many start and names who is left out; the start stays possible', async () => {
    const absent = [
      { id: 'p-1', name: 'Milan Hudák', nickname: null },
      { id: 'p-2', name: 'Igor Šimko', nickname: null },
    ];
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0, startCount: 9, absent };
    fakeServer(state);
    renderScreen();
    fireEvent.click(within(await region('Deti')).getByRole('button', { name: 'Spustiť kategóriu' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Spustenie rozdelí 9 hráčov do skupín.')).toBeInTheDocument();
    const list = within(dialog).getByRole('list', { name: 'Neprítomní, ktorí sa vynechajú (2)' });
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Milan Hudák', 'Igor Šimko']);
    expect(within(dialog).getByRole('button', { name: 'Spustiť kategóriu' })).toBeEnabled();
  });

  it('DIV-004 AC6 (#1478): when the count cannot be read, the dialog names who is left out from the players list', async () => {
    const person = (id: string, name: string, arrivedAt: string | null) => ({ id, name, age: 20, sex: 'M', status: 'active', divisionId: null, arrivedAt });
    const players = [person('p-1', 'Peter Novák', '2026-12-29T07:30:00.000Z'), person('p-2', 'Milan Hudák', null)];
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0, failSizes: true, players };
    fakeServer(state);
    renderScreen();
    fireEvent.click(within(await region('Deti')).getByRole('button', { name: 'Spustiť kategóriu' }));
    const dialog = await screen.findByRole('dialog');
    const list = await within(dialog).findByRole('list', { name: 'Neprítomní, ktorí sa vynechajú (1)' });
    expect(list).toHaveTextContent('Milan Hudák');
    expect(within(dialog).getByText('Spustenie rozdelí 1 hráča do skupín.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Spustiť kategóriu' })).toBeEnabled();
  });

  it('DIV-004 AC6 (#1478): with nobody present the dialog says why and Confirm stays off', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0, startCount: 0, absent: [{ id: 'p-1', name: 'Milan Hudák', nickname: null }] };
    fakeServer(state);
    renderScreen();
    fireEvent.click(within(await region('Deti')).getByRole('button', { name: 'Spustiť kategóriu' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Nikto z hráčov tejto kategórie nie je prítomný/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Spustiť kategóriu' })).toBeDisabled();
  });

  it('DIV-004 AC2: Escape closes the dialog without a move', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0 };
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Spustiť kategóriu' }));
    await screen.findByRole('dialog');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(state.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });
});

describe('DIV-004 AC1-2: a confirmed move reaches the server and the card shows its stage', () => {
  it('DIV-004 AC3: confirming the start moves the card to started and shows the uneven-groups warning from the reply', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0, unevenWarning: 'UNEVEN_GROUP_SIZES' };
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Spustiť kategóriu' }));
    fireEvent.click(await startConfirm());
    expect(await screen.findByText(/Kategória Deti začala\. Skupiny sú vygenerované/)).toHaveTextContent('Skupiny sú nevyvážené alebo má niektorá menej ako 3 hráčov.');
    expect(screen.queryByRole('dialog')).toBeNull();
    const again = await region('Deti');
    expect(within(again).getByText('Začatá')).toHaveAttribute('aria-current', 'step');
    expect(state.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/start'))).toHaveLength(1);
  });

  it('DIV-008 AC1: confirming the lock moves the card to the group stage and says how many matches were made', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'started')], calls: [], listReads: 0, matchesCount: 6 };
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Začať zápasy v skupinách' }));
    fireEvent.click(await lockConfirm());
    expect(await screen.findByText('Zápasy v skupinách kategórie Deti sa začali. Vytvorilo sa 6 zápasov.')).toBeInTheDocument();
    const again = await region('Deti');
    expect(within(again).getByText('Skupinová fáza')).toHaveAttribute('aria-current', 'step');
  });
});

describe('DIV-008 AC1: the lock confirmation from the card', () => {
  it('names the group that will have no match and gives the group and player counts', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'started')], calls: [], listReads: 0, groups: [{ name: 'Skupina 1', players: 4 }, { name: 'Skupina 2', players: 1 }] };
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Začať zápasy v skupinách' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Kategória má 2 skupiny.')).toBeInTheDocument();
    expect(within(dialog).getByText('V skupinách je 5 hráčov.')).toBeInTheDocument();
    expect(within(dialog).getByText('Skupina 2 má iba jedného hráča, takže v nej nebude žiadny zápas.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Začať zápasy' })).toBeEnabled();
    expect(state.calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('DIV-004 AC2: every refusal has its own text and the list shows the stage the server has', () => {
  const cases: Array<{ name: string; move: 'start' | 'lock'; stage: string; refusal: 'startRefusal' | 'lockRefusal'; answer: Refusal; text: string }> = [
    { name: 'the groups are not drawn', move: 'lock', stage: 'started', refusal: 'lockRefusal', answer: { status: 400, code: 'VALIDATION_ERROR' }, text: 'Skupiny ešte nie sú vytvorené, preto sa zápasy v skupinách nedajú začať. Najprv kategóriu spustite.' },
    { name: 'a group has fewer than two players', move: 'lock', stage: 'started', refusal: 'lockRefusal', answer: { status: 409, code: 'INVALID_STATE', field: 'groupSize' }, text: 'Niektorá skupina má menej ako dvoch hráčov, preto sa zápasy v skupinách nedajú začať. Presuňte hráčov v obrazovke Skupiny a skúste to znova.' },
    { name: 'a player has no group', move: 'lock', stage: 'started', refusal: 'lockRefusal', answer: { status: 409, code: 'INVALID_STATE', field: 'playerId' }, text: 'Nie každý aktívny hráč má skupinu, alebo je v skupine odhlásený hráč. Hráčov bez skupiny nájdete v obrazovke Hráči cez filter „Bez skupiny“; presuňte ich do skupiny a skúste to znova.' },
    { name: 'the division is empty', move: 'start', stage: 'pool', refusal: 'startRefusal', answer: { status: 400, code: 'VALIDATION_ERROR', field: 'divisionId' }, text: 'V kategórii nie sú žiadni hráči, preto sa nedá spustiť. Najprv do nej pridajte hráčov.' },
    { name: 'another admin moved it', move: 'start', stage: 'pool', refusal: 'startRefusal', answer: { status: 409, code: 'MATCH_LOCKED' }, text: 'Kategóriu medzitým posunul iný správca. Zoznam sa obnovil a ukazuje aktuálnu fázu.' },
    { name: 'the division is gone', move: 'start', stage: 'pool', refusal: 'startRefusal', answer: { status: 404, code: 'NOT_FOUND' }, text: 'Kategória už neexistuje. Zoznam sa obnovil.' },
    { name: 'a manual place does not fit the new group count', move: 'start', stage: 'pool', refusal: 'startRefusal', answer: { status: 409, code: 'CONFLICT', field: 'groupId' }, text: 'Ručne zaradení hráči sa nezmestia do nového počtu skupín. Upravte ich miesta v obrazovke Skupiny.' },
    { name: 'the session ended', move: 'start', stage: 'pool', refusal: 'startRefusal', answer: { status: 401, code: 'UNAUTHORIZED' }, text: 'Relácia správcu skončila. Prihláste sa znova.' },
    { name: 'another action is still running', move: 'lock', stage: 'started', refusal: 'lockRefusal', answer: { status: 409, code: 'CONFLICT' }, text: 'Krok sa nepodarilo dokončiť, pretože iná akcia ešte prebieha. Zoznam sa obnovil; skontrolujte fázu a skúste znova.' },
  ];

  for (const item of cases) {
    it(`DIV-004 AC2: refusal, ${item.name}: the dialog closes, the text says what to do, and the list is read again`, async () => {
      const state: StageState = { divisions: [division('d-deti', 'Deti', item.stage)], calls: [], listReads: 0, [item.refusal]: item.answer };
      fakeServer(state);
      renderScreen();
      const deti = await region('Deti');
      const readsBefore = state.listReads;
      fireEvent.click(within(deti).getByRole('button', { name: item.move === 'start' ? 'Spustiť kategóriu' : 'Začať zápasy v skupinách' }));
      if (item.move === 'lock') await lockConfirm();
      else await startConfirm();
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: item.move === 'start' ? 'Spustiť kategóriu' : 'Začať zápasy' }));
      expect(await screen.findByText(item.text)).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).toBeNull();
      // A session that ended is not read again (the admin is signed out); every other refusal reads the list.
      if (item.answer.status === 401) expect(state.listReads).toBe(readsBefore);
      else expect(state.listReads).toBeGreaterThan(readsBefore);
    });
  }

  it('DIV-004 AC2: a moved division shows the server stage on its card after the refusal', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0, startRefusal: { status: 409, code: 'MATCH_LOCKED' } };
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    state.divisions[0].stage = 'started'; // another admin started it meanwhile
    fireEvent.click(within(deti).getByRole('button', { name: 'Spustiť kategóriu' }));
    fireEvent.click(await startConfirm());
    await screen.findByText('Kategóriu medzitým posunul iný správca. Zoznam sa obnovil a ukazuje aktuálnu fázu.');
    const again = await region('Deti');
    expect(within(again).getByText('Začatá')).toHaveAttribute('aria-current', 'step');
  });
});

describe('DIV-004 AC2: a lost answer is sent again with the same request id, and a changed stage is never sent', () => {
  it('DIV-004 AC2: a lost start keeps the dialog open; the second attempt carries the same request id and starts the division once', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0, dropFirstStart: true };
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Spustiť kategóriu' }));
    fireEvent.click(await startConfirm());
    expect(await screen.findByText(/Odpoveď servera nedorazila/)).toBeInTheDocument();
    // The focus goes to Cancel once the request is over; the dialog stays open.
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
    // The dialog is still open with the same move.
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Spustiť kategóriu' }));
    await screen.findByText(/Kategória (Deti|Ženy) začala\. Skupiny sú vygenerované/);
    const starts = state.calls.filter((c) => c.path.endsWith('/start'));
    expect(starts).toHaveLength(2);
    expect(starts[0].requestId).not.toBe('');
    expect(starts[1].requestId).toBe(starts[0].requestId);
  });

  it('DIV-004 AC2: a stage that changed while the dialog was open closes it and the old move is not sent', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0 };
    const client = (() => {
      fakeServer(state);
      return renderScreen();
    })();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Spustiť kategóriu' }));
    await screen.findByRole('dialog');
    // Another admin started the division; the screen reads the list again.
    state.divisions[0].stage = 'started';
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['admin', 'divisions'] });
    });
    expect(await screen.findByText('Kategória Deti sa medzitým presunula do fázy Začatá. Krok sa neodoslal; otvorte ho znova.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(state.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });
});

describe('DIV-004 AC4: one division moving does not block the others', () => {
  it('DIV-004 AC4: while one division starts, another division keeps its enabled stage button', async () => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state: StageState = {
      divisions: [division('d-deti', 'Deti', 'pool'), division('d-zeny', 'Ženy', 'pool')],
      calls: [],
      listReads: 0,
      holdStart: hold,
    };
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Spustiť kategóriu' }));
    fireEvent.click(await startConfirm());
    const zeny = await region('Ženy');
    expect(within(zeny).getByRole('button', { name: 'Spustiť kategóriu' })).toBeEnabled();
    release();
    await screen.findByText(/Kategória (Deti|Ženy) začala\. Skupiny sú vygenerované/);
  });
});

describe('DIV-004 AC2: a move whose answer is lost is reported where the division is, and the focus goes back to Cancel', () => {
  it('DIV-004 AC2: a lost start that the server did apply says where the division is, never that it was not sent, and sends nothing again', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0, applyThenLoseFirstStart: true };
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Spustiť kategóriu' }));
    fireEvent.click(await startConfirm());
    expect(await screen.findByText('Kategória Deti je už vo fáze Začatá.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/neodoslal/)).toBeNull();
    expect(state.calls.filter((c) => c.path.endsWith('/start'))).toHaveLength(1);
  });

  it('DIV-004 AC2: Shift+Tab from the dialog itself stays inside the dialog', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'pool')], calls: [], listReads: 0 };
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Spustiť kategóriu' }));
    await startConfirm();
    const dialog = screen.getByRole('dialog');
    dialog.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(within(dialog).getByRole('button', { name: 'Spustiť kategóriu' })).toHaveFocus();
  });
});

describe('DIV-004 AC4: a late answer does not close another division\'s dialog', () => {
  it('DIV-004 AC4: while one start is on its way, the admin opens another division; the late answer keeps that dialog', async () => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state: StageState = {
      divisions: [division('d-deti', 'Deti', 'pool'), division('d-zeny', 'Ženy', 'pool')],
      calls: [],
      listReads: 0,
      holdStart: hold,
    };
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Spustiť kategóriu' }));
    fireEvent.click(await startConfirm());
    const zeny = await region('Ženy');
    fireEvent.click(within(zeny).getByRole('button', { name: 'Spustiť kategóriu' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Spustiť kategóriu Ženy?');
    release();
    await screen.findByText(/Kategória Deti začala/);
    expect(screen.getByRole('dialog')).toHaveTextContent('Spustiť kategóriu Ženy?');
  });
});

describe('DIV-008 AC1: a group size from an earlier opening is not shown as the current one', () => {
  /** Opens the lock of Deti from its card and returns the dialog. */
  async function openLock() {
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Začať zápasy v skupinách' }));
    return screen.findByRole('dialog');
  }

  /** Fills the query cache with the sizes of one opening, then closes the dialog without a move. */
  async function fillCacheAndClose() {
    const dialog = await openLock();
    await lockConfirm();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  }

  it('DIV-008 AC1: while the read of this opening is on its way, the cached counts are not shown and Confirm stays off', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'started')], calls: [], listReads: 0, groups: [{ name: 'Skupina 1', players: 4 }] };
    fakeServer(state);
    renderScreen();
    await fillCacheAndClose();
    state.groups = [{ name: 'Skupina 1', players: 5 }];
    let release: () => void = () => undefined;
    state.holdGroups = new Promise<void>((resolve) => {
      release = resolve;
    });
    const dialog = await openLock();
    expect(within(dialog).queryByText('V skupinách sú 4 hráči.')).not.toBeInTheDocument();
    expect(within(dialog).getByText('Načítavam skupiny, aby sa ukázala ich veľkosť…')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Začať zápasy' })).toBeDisabled();
    state.holdGroups = undefined;
    release();
    expect(await within(dialog).findByText('V skupinách je 5 hráčov.')).toBeInTheDocument();
    expect(within(dialog).queryByText('V skupinách sú 4 hráči.')).not.toBeInTheDocument();
    await lockConfirm();
  });

  it('DIV-008 AC1: when the read of this opening fails, the cached counts are not shown, the error and the retry are', async () => {
    const state: StageState = { divisions: [division('d-deti', 'Deti', 'started')], calls: [], listReads: 0, groups: [{ name: 'Skupina 1', players: 4 }] };
    fakeServer(state);
    renderScreen();
    await fillCacheAndClose();
    state.failGroups = true;
    const dialog = await openLock();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Skupiny sa nepodarilo načítať');
    expect(within(dialog).queryByText('V skupinách sú 4 hráči.')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Skúsiť znova' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Začať zápasy' })).toBeDisabled();
    expect(state.calls.some((c) => c.method === 'POST')).toBe(false);
  });
});
