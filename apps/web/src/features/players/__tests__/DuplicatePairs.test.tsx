// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { DuplicatePairs } from '../DuplicatePairs';
import { duplicatesKey } from '../duplicates-api';
import { reportUnauthorized } from '../../admin/session';

vi.mock('../../admin/session', () => ({ reportUnauthorized: vi.fn() }));

// Synthetic players (Slovak sample names, docs/05-slovak.md). The fake server answers the duplicates and merge routes the way
// the real server does (the name ignoring case and diacritics, the same age and the same sex; a stored answer for the same
// request id comes back again); the typed client and the merge client run unchanged.
interface FakePlayer {
  id: string;
  name: string;
  age: number | null;
  sex: string | null;
  status: string;
  source: string;
  divisionId: string | null;
  createdAt: string;
}

const player = (id: string, name: string, createdAt: string, sex = 'F'): FakePlayer => ({
  id,
  name,
  age: 34,
  sex,
  status: 'active',
  source: 'qr',
  divisionId: 'd1',
  createdAt,
});

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const P3 = '33333333-3333-4333-8333-333333333333';
const P4 = '44444444-4444-4444-8444-444444444444';
const T1 = '2026-12-01T08:00:00.000Z';
const T2 = '2026-12-05T08:00:00.000Z';
const T3 = '2026-12-03T08:00:00.000Z';

/** The registration time as the screen shows it (the same call as the component). */
const when = (iso: string) => new Date(iso).toLocaleString('sk', { dateStyle: 'short', timeStyle: 'short' });

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * One answer of the merge route: a status and body (with an optional effect on the shared copy, as another admin would
 * make it), `'lost'` (no answer), `'saved-lost'` (saved, the answer is lost), `'bad200'` (a 2xx without the kept id), or
 * `{ hold }` (the merge waits until `hold` resolves, then succeeds).
 */
type MergeAnswer = { status: number; body: unknown; effect?: () => void } | 'lost' | 'saved-lost' | 'bad200' | { hold: Promise<void> };

function fakeServer(initial: { pairs: FakePlayer[][]; answers?: MergeAnswer[]; pairsGate?: Promise<void> }) {
  let players: FakePlayer[] = initial.pairs.flat();
  const answers = [...(initial.answers ?? [])];
  const stored = new Map<string, { status: number; body: unknown }>();
  const mergeCalls: Array<{ keepId: string; removeId: string; requestId: string | null }> = [];
  const pairsOf = (list: FakePlayer[]) => {
    const out: { a: FakePlayer; b: FakePlayer }[] = [];
    const key = (p: FakePlayer) => `${p.name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()}|${p.age}|${p.sex}`;
    for (const a of list) for (const b of list) if (key(a) === key(b) && a.createdAt < b.createdAt) out.push({ a, b });
    return out;
  };
  const state = { pairsFailing: false };
  const doMerge = (keepId: string, removeId: string) => {
    players = players.filter((p) => p.id !== removeId);
    return { status: 200, body: { keptId: keepId, movedMatches: 0, movedMembership: false } };
  };
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/public/tournament') {
      return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: [{ id: 'd1', name: 'Muži 18–35', stage: 'groups' }] });
    }
    if (url.pathname === '/api/admin/players/duplicates' && method === 'GET') {
      if (initial.pairsGate) await initial.pairsGate;
      if (state.pairsFailing) return reply(500, { code: 'INTERNAL_ERROR' });
      return reply(200, { pairs: pairsOf(players).map(({ a, b }) => ({ reason: 'same_name_and_age', a, b })) });
    }
    if (url.pathname === '/api/admin/players/merge' && method === 'POST') {
      const body = JSON.parse(String(init?.body)) as { keepId: string; removeId: string };
      const requestId = new Headers(init?.headers).get('X-Request-ID');
      mergeCalls.push({ ...body, requestId });
      if (requestId && stored.has(requestId)) {
        const again = stored.get(requestId)!;
        return reply(again.status, again.body);
      }
      const next = answers.shift();
      if (next === 'lost') throw new TypeError('network');
      let result: { status: number; body: unknown };
      if (next && typeof next === 'object' && 'hold' in next) {
        await next.hold;
        result = doMerge(body.keepId, body.removeId);
      } else if (next === 'bad200') {
        result = { status: 200, body: {} };
      } else if (next && typeof next === 'object' && 'status' in next) {
        next.effect?.();
        result = next;
      } else if (!players.some((p) => p.id === body.keepId) || !players.some((p) => p.id === body.removeId)) {
        result = { status: 404, body: { code: 'NOT_FOUND' } };
      } else {
        result = doMerge(body.keepId, body.removeId);
      }
      if (requestId) stored.set(requestId, result);
      if (next === 'saved-lost') throw new TypeError('network');
      return reply(result.status, result.body);
    }
    return reply(404, { code: 'NOT_FOUND' });
  });
  vi.stubGlobal('fetch', fetchMock);
  return {
    fetchMock,
    mergeCalls,
    state,
    /** Removes a record on the shared copy, as another admin would. */
    remove: (id: string) => {
      players = players.filter((p) => p.id !== id);
    },
    /** Adds a record on the shared copy, as another admin would. */
    add: (p: FakePlayer) => {
      players = [...players, p];
    },
  };
}

function renderSection(props: { onMerged?: (id: string) => void; actionToken?: number } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onMerged = props.onMerged ?? vi.fn();
  const ui = (actionToken: number) => (
    <QueryClientProvider client={client}>
      <DuplicatePairs disabled={false} onMerged={onMerged} actionToken={actionToken} />
    </QueryClientProvider>
  );
  const view = render(ui(props.actionToken ?? 0));
  return { client, onMerged, rerender: (actionToken: number) => view.rerender(ui(actionToken)) };
}

const pairItems = () => Array.from(document.querySelectorAll<HTMLElement>('li.admin-duplicate-pair'));
const pairItem = (name: string, index = 0) => {
  const found = pairItems().filter((li) => li.textContent?.includes(name));
  if (!found[index]) throw new Error(`no pair ${name} #${index}`);
  return found[index];
};
/** The merge button of the pair (one per pair; the name carries both records' names and times). */
const mergeButton = (item: HTMLElement) => within(item).getByRole('button', { name: /^Zlúčiť záznamy:/ });
/** Opens the confirmation of the pair with this name (the first one unless `index` says otherwise). */
async function openMerge(name: string, index = 0) {
  const item = await waitFor(() => pairItem(name, index));
  fireEvent.click(mergeButton(item));
  return screen.findByRole('dialog');
}
/** Presses the confirmation's merge button. */
const confirmInDialog = () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zlúčiť záznamy' }));
/** The record blocks of the open confirmation. */
const keptBlock = () => screen.getByRole('dialog').querySelector<HTMLElement>('[data-record="kept"]')!;
const removedBlock = () => screen.getByRole('dialog').querySelector<HTMLElement>('[data-record="removed"]')!;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(reportUnauthorized).mockClear();
});

describe('REG-004 AC2: the possible duplicates are shown with what helps the admin decide', () => {
  it('REG-004 AC2: the count is in full Slovak plural forms, and both records show name, age, status, source, time and division', async () => {
    fakeServer({
      pairs: [
        [player(P1, 'Mária Kováčová', T1), player(P2, 'Maria Kovacova', T2)],
        [player(P3, 'Ján Varga', T3, 'M'), player(P4, 'Ján Varga', '2026-12-03T09:00:00.000Z', 'M')],
      ],
    });
    renderSection();
    expect(await screen.findByRole('heading', { name: 'Možné duplicity: 2 dvojice' })).toBeInTheDocument();
    const item = pairItem('Mária Kováčová');
    expect(within(item).getByText('Mária Kováčová')).toBeInTheDocument();
    expect(within(item).getByText('Maria Kovacova')).toBeInTheDocument();
    expect(within(item).getAllByText('Vek: 34')).toHaveLength(2);
    expect(within(item).getAllByText('Aktívny')).toHaveLength(2);
    expect(within(item).getAllByText('QR kód')).toHaveLength(2);
    expect(within(item).getAllByText(`Prihlásený: ${when(T1)}`)).toHaveLength(1);
    expect(within(item).getAllByText(`Prihlásený: ${when(T2)}`)).toHaveLength(1);
    expect(await within(item).findAllByText(/^Kategória: Muži 18–35$/)).toHaveLength(2);
    expect(within(item).queryAllByRole('radio')).toHaveLength(0);
  });

  it('REG-004 AC2: with no possible duplicate the section is one quiet line and no list', async () => {
    fakeServer({ pairs: [] });
    renderSection();
    expect(await screen.findByText('Žiadne možné duplicity.')).toBeInTheDocument();
    expect(pairItems()).toHaveLength(0);
  });

  it('REG-004 AC2: the section says that two different people can share a name, age and sex, and that such a pair can be left alone', async () => {
    fakeServer({ pairs: [[player(P1, 'Martin Čulák', T1, 'M'), player(P2, 'Martin Čulák', T2, 'M')]] });
    renderSection();
    await waitFor(() => pairItem('Martin Čulák'));
    expect(screen.getByText(/Dvaja rôzni ľudia môžu mať rovnaké meno, vek aj pohlavie\./)).toBeInTheDocument();
    expect(screen.getByText(/Takáto dvojica sa dá nechať tak, ako je\./)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('REG-004 AC2: one merge button per pair, enabled at once: no choice is needed first', async () => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]] });
    renderSection();
    const item = await waitFor(() => pairItem('Mária Kováčová'));
    expect(mergeButton(item)).toBeEnabled();
    expect(screen.queryByText(/Najprv vyberte/)).toBeNull();
  });

  it('REG-004 AC2: the loading text shows on the first load, and a failed background refetch is said while the last list stays', async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const server = fakeServer({ pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]], pairsGate: gate });
    const { client } = renderSection();
    expect(await screen.findByText('Možné duplicity sa načítavajú…')).toBeInTheDocument();
    open();
    await waitFor(() => pairItem('Mária Kováčová'));
    server.state.pairsFailing = true;
    await act(async () => {
      await client.invalidateQueries({ queryKey: duplicatesKey() });
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Možné duplicity sa nepodarilo obnoviť.');
    expect(pairItem('Mária Kováčová')).toBeInTheDocument();
  });
});

describe('REG-004 AC2: the confirmation names both records and the earlier one stays unless the admin swaps', () => {
  it('REG-004 AC2: the earlier registration is preset to stay; the deleted block shows its own time, and the request deletes that record', async () => {
    const server = fakeServer({ pairs: [[player(P1, 'Martin Čulák', T1, 'M'), player(P2, 'Martin Čulák', T2, 'M')]] });
    renderSection();
    const dialog = await openMerge('Martin Čulák');
    expect(keptBlock()).toHaveTextContent(when(T1));
    expect(removedBlock()).toHaveTextContent(when(T2));
    expect(dialog).toHaveAccessibleName(`Zlúčiť záznam Martin Čulák, prihlásený ${when(T2)} do záznamu Martin Čulák, prihlásený ${when(T1)}?`);
    confirmInDialog();
    await waitFor(() => expect(server.mergeCalls).toHaveLength(1));
    expect(server.mergeCalls[0]).toMatchObject({ keepId: P1, removeId: P2 });
  });

  it('REG-004 AC2: swapped to keep the later registration, the deleted block shows the earlier time and the request deletes that record', async () => {
    const server = fakeServer({ pairs: [[player(P1, 'Martin Čulák', T1, 'M'), player(P2, 'Martin Čulák', T2, 'M')]] });
    renderSection();
    await openMerge('Martin Čulák');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vymeniť, ktorý záznam zostane' }));
    expect(keptBlock()).toHaveTextContent(when(T2));
    expect(removedBlock()).toHaveTextContent(when(T1));
    confirmInDialog();
    await waitFor(() => expect(server.mergeCalls).toHaveLength(1));
    expect(server.mergeCalls[0]).toMatchObject({ keepId: P2, removeId: P1 });
    // The record the block named as deleted is the one gone from the shared copy.
    expect(await screen.findByText(new RegExp(`bol zlúčený do záznamu Martin Čulák, prihlásený ${when(T2).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`))).toBeInTheDocument();
  });

  it('REG-004 AC2: the dialog text says whose data stays, what is lost, the link, the division and the place in a group', async () => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]] });
    renderSection();
    const dialog = await openMerge('Mária Kováčová');
    expect(dialog).toHaveTextContent('Zostanú údaje záznamu Mária Kováčová, prihlásený');
    expect(dialog).toHaveTextContent('Záznam Mária Kováčová, prihlásený');
    expect(dialog).toHaveTextContent('sa zmaže a nedá sa obnoviť.');
    expect(dialog).toHaveTextContent('Telefón a e-mail zmazaného záznamu sa stratia, aj keď ponechaný záznam nemá telefón ani e-mail.');
    expect(dialog).toHaveTextContent('Osobný odkaz zmazaného záznamu prestane fungovať hneď. Hráč má odteraz používať odkaz záznamu');
    expect(dialog).toHaveTextContent('Miesto v skupine a zápasy, ak nejaké má, sa presunú na ponechaný záznam.');
    expect(dialog).toHaveTextContent('ak ju má a zmazaný záznam má miesto v skupine alebo zápasy.');
    expect(within(dialog).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
  });

  it('REG-004 AC2: a merged answer names both records with their times, drops the pair and tells the screen which record is gone', async () => {
    const server = fakeServer({ pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]] });
    const onMerged = vi.fn();
    renderSection({ onMerged });
    await openMerge('Mária Kováčová');
    confirmInDialog();
    expect(await screen.findByText(`Záznam Mária Kováčová, prihlásený ${when(T2)} bol zlúčený do záznamu Mária Kováčová, prihlásený ${when(T1)}.`)).toBeInTheDocument();
    expect(server.mergeCalls[0]).toMatchObject({ keepId: P1, removeId: P2 });
    expect(onMerged).toHaveBeenCalledWith(P2);
    await waitFor(() => expect(pairItems()).toHaveLength(0));
    expect(screen.getByRole('status')).toHaveFocus();
  });

  it('REG-004 AC2: a 401 on the merge reports the ended session and says nothing about the pair', async () => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]], answers: [{ status: 401, body: { code: 'UNAUTHORIZED' } }] });
    renderSection();
    await openMerge('Mária Kováčová');
    confirmInDialog();
    await waitFor(() => expect(reportUnauthorized).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('REG-004 AC2: three equal records give three pairs, each with its own button', () => {
  it('REG-004 AC2: the three pairs have three distinct merge button names; after one merge the pair left is read again from the server', async () => {
    const server = fakeServer({
      pairs: [[player(P1, 'Ján Varga', T1, 'M'), player(P2, 'Ján Varga', T2, 'M'), player(P3, 'Ján Varga', T3, 'M')]],
    });
    renderSection();
    expect(await screen.findByRole('heading', { name: 'Možné duplicity: 3 dvojice' })).toBeInTheDocument();
    const names = pairItems().map((item) => mergeButton(item).getAttribute('aria-label'));
    expect(new Set(names).size).toBe(3);
    await openMerge('Ján Varga', 0);
    confirmInDialog();
    expect(await screen.findByRole('heading', { name: 'Možná duplicita: 1 dvojica' })).toBeInTheDocument();
    expect(server.mergeCalls[0]).toMatchObject({ keepId: P1, removeId: P2 });
  });
});

describe('REG-004 AC2: every refusal and failure has its own text, and the pair keeps its state', () => {
  const refusal = (reason: string, matchIds: string[] = []): MergeAnswer => ({ status: 409, body: { code: 'CONFLICT', reason, matchIds } });
  const cases: [string, MergeAnswer[], RegExp][] = [
    ['PLAYER_IN_PLAY', [{ status: 409, body: { code: 'MATCH_ALREADY_LIVE', reason: 'PLAYER_IN_PLAY', matchIds: ['m1'] } }], /je v zápase, ktorý sa práve hrá alebo ho zapisuje rozhodca.*Počet zápasov, ktoré bránia zlúčeniu: 1/],
    ['BOTH_IN_GROUPS', [refusal('BOTH_IN_GROUPS')], /Ak sú skupiny zamknuté, zlúčenie nie je možné/],
    ['GROUP_LOCKED', [refusal('GROUP_LOCKED')], /zamknutej skupine/],
    ['DIVISIONS_DIFFER', [refusal('DIVISIONS_DIFFER')], /rôznych kategóriách/],
    ['FINAL_PLACING_SET', [refusal('FINAL_PLACING_SET')], /konečné umiestnenie/],
    ['KEPT_PLAYER_NOT_ACTIVE', [refusal('KEPT_PLAYER_NOT_ACTIVE')], /nie je aktívny/],
    ['MATCH_CONFLICT', [refusal('MATCH_CONFLICT', ['m2', 'm3'])], /Ak ide o dvoch rôznych hráčov, nechajte oba záznamy tak, ako sú\.\s*Počet zápasov, ktoré bránia zlúčeniu: 2/],
    ['NOT_A_DUPLICATE', [refusal('NOT_A_DUPLICATE')], /nemajú zhodné meno, vek a pohlavie/],
    ['404 (already gone)', [{ status: 404, body: { code: 'NOT_FOUND' } }], /pravdepodobne zlúčenie už prebehlo/],
    ['500', [{ status: 500, body: { code: 'INTERNAL_ERROR' } }], /Zlúčenie sa nepodarilo\./],
    ['no answer on every try', ['lost', 'lost', 'lost'], /nie je isté, či sa zlúčenie uložilo/],
    ['a 2xx without the kept id, every try', ['bad200', 'bad200', 'bad200'], /nie je isté, či sa zlúčenie uložilo/],
    ['409 CONFLICT without a reason, every try', [{ status: 409, body: { code: 'CONFLICT' } }, { status: 409, body: { code: 'CONFLICT' } }, { status: 409, body: { code: 'CONFLICT' } }], /nie je isté, či sa zlúčenie uložilo/],
  ];

  it.each(cases)('REG-004 AC2: the answer %s shows its own text on that pair and the dialog closes', async (_name, answers, text) => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]], answers });
    renderSection();
    await openMerge('Mária Kováčová');
    confirmInDialog();
    const alert = await waitFor(() => within(pairItem('Mária Kováčová')).getByRole('alert'), { timeout: 3000 });
    expect(alert).toHaveTextContent(text);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('REG-004 AC2: a refusal without matches in the way names no count', async () => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]], answers: [refusal('BOTH_IN_GROUPS', ['m1'])] });
    renderSection();
    await openMerge('Mária Kováčová');
    confirmInDialog();
    const alert = await waitFor(() => within(pairItem('Mária Kováčová')).getByRole('alert'));
    expect(alert.textContent).not.toMatch(/Počet zápasov/);
  });

  it('REG-004 AC2: a lost answer is sent again at once with the same request id, and the merge that was done is reported as done', async () => {
    const server = fakeServer({ pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]], answers: ['lost'] });
    renderSection();
    await openMerge('Mária Kováčová');
    confirmInDialog();
    expect(await screen.findByText(/bol zlúčený do záznamu/)).toBeInTheDocument();
    expect(server.mergeCalls).toHaveLength(2);
    expect(server.mergeCalls[0].requestId).toBeTruthy();
    expect(server.mergeCalls[1].requestId).toBe(server.mergeCalls[0].requestId);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('REG-004 AC2: while a lost answer is sent again the admin is told it is trying again', async () => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]], answers: ['lost', 'lost'] });
    renderSection();
    await openMerge('Mária Kováčová');
    confirmInDialog();
    expect(await screen.findByText('Odpoveď servera nedorazila. Zlúčenie sa odosiela znova…', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(await screen.findByText(/bol zlúčený do záznamu/, {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('REG-004 AC2: a merge saved before its answer was lost ends in the true state: the pair is gone and no refusal is shown', async () => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]], answers: ['saved-lost'] });
    renderSection();
    await openMerge('Mária Kováčová');
    confirmInDialog();
    expect(await screen.findByText(/bol zlúčený do záznamu/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    await waitFor(() => expect(pairItems()).toHaveLength(0));
  });

  it('REG-004 AC2: an unknown answer sent again with the same choice keeps its id; a changed choice gets a new one', async () => {
    const server = fakeServer({
      pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]],
      answers: ['lost', 'lost', 'lost', 'lost', 'lost', 'lost'],
    });
    renderSection();
    await openMerge('Mária Kováčová');
    confirmInDialog();
    await waitFor(() => expect(within(pairItem('Mária Kováčová')).getByRole('alert')).toHaveTextContent('nie je isté'), { timeout: 3000 });
    const first = server.mergeCalls[0].requestId;
    // The same choice again: the same id.
    await openMerge('Mária Kováčová');
    confirmInDialog();
    await waitFor(() => expect(server.mergeCalls.length).toBeGreaterThanOrEqual(6), { timeout: 3000 });
    expect(server.mergeCalls.slice(3).every((call) => call.requestId === first)).toBe(true);
    // The admin swaps the record: a changed choice, so a new id.
    await openMerge('Mária Kováčová');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vymeniť, ktorý záznam zostane' }));
    confirmInDialog();
    await waitFor(() => expect(server.mergeCalls.length).toBeGreaterThanOrEqual(7), { timeout: 3000 });
    expect(server.mergeCalls[6].requestId).not.toBe(first);
  });

  it('REG-004 AC2: a refusal of a pair that has left the list is dropped, not shown', async () => {
    const server = fakeServer({
      pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]],
      answers: [{ status: 409, body: { code: 'CONFLICT', reason: 'NOT_A_DUPLICATE', matchIds: [] }, effect: () => server.remove(P2) }],
    });
    renderSection();
    await openMerge('Mária Kováčová');
    confirmInDialog();
    await waitFor(() => expect(pairItems()).toHaveLength(0));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/nemajú zhodné meno, vek a pohlavie/)).toBeNull();
  });

  it('REG-004 AC2: a gone or unknown answer whose pair has left the list says so neutrally, and takes the focus', async () => {
    const server = fakeServer({
      pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]],
      answers: [{ status: 404, body: { code: 'NOT_FOUND' }, effect: () => server.remove(P2) }],
    });
    renderSection();
    await openMerge('Mária Kováčová');
    confirmInDialog();
    const notice = await screen.findByText('Dvojica už v zozname nie je. Skontrolujte zoznam hráčov.');
    expect(notice).toHaveFocus();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('REG-004 AC2: two pairs keep their own swap and their own message', async () => {
    fakeServer({
      pairs: [
        [player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)],
        [player(P3, 'Ján Varga', T3, 'M'), player(P4, 'Ján Varga', '2026-12-03T09:00:00.000Z', 'M')],
      ],
      answers: [refusal('NOT_A_DUPLICATE')],
    });
    renderSection();
    await openMerge('Mária Kováčová');
    confirmInDialog();
    await waitFor(() => expect(within(pairItem('Mária Kováčová')).getByRole('alert')).toHaveTextContent('nemajú zhodné meno, vek a pohlavie'));
    // The second pair: swapped, and no message.
    await openMerge('Ján Varga');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vymeniť, ktorý záznam zostane' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zrušiť' }));
    expect(within(pairItem('Ján Varga')).queryByRole('alert')).toBeNull();
    await openMerge('Ján Varga');
    expect(keptBlock()).toHaveTextContent(when('2026-12-03T09:00:00.000Z'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zrušiť' }));
    expect(within(pairItem('Mária Kováčová')).getByRole('alert')).toHaveTextContent('nemajú zhodné meno, vek a pohlavie');
  });

  it('REG-004 AC2: a swap made for a pair is kept when the confirmation is opened again after a refusal', async () => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]], answers: [refusal('KEPT_PLAYER_NOT_ACTIVE')] });
    renderSection();
    await openMerge('Mária Kováčová');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vymeniť, ktorý záznam zostane' }));
    confirmInDialog();
    await waitFor(() => expect(within(pairItem('Mária Kováčová')).getByRole('alert')).toHaveTextContent('nie je aktívny'));
    await openMerge('Mária Kováčová');
    expect(keptBlock()).toHaveTextContent(when(T2));
  });

  it('REG-004 AC2: a swap clears the message of its pair; a new merge clears the notice and the pair\'s message while it runs', async () => {
    let open!: () => void;
    const hold = new Promise<void>((resolve) => {
      open = resolve;
    });
    const server = fakeServer({
      pairs: [
        [player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)],
        [player(P3, 'Ján Varga', T3, 'M'), player(P4, 'Ján Varga', '2026-12-03T09:00:00.000Z', 'M')],
      ],
      answers: [{ status: 409, body: { code: 'CONFLICT', reason: 'NOT_A_DUPLICATE', matchIds: [] } }, { hold }],
    });
    renderSection();
    // A merge of the first pair is refused: its message shows.
    await openMerge('Mária Kováčová');
    confirmInDialog();
    await waitFor(() => expect(within(pairItem('Mária Kováčová')).getByRole('alert')).toBeInTheDocument());
    // A swap clears that message.
    await openMerge('Mária Kováčová');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vymeniť, ktorý záznam zostane' }));
    expect(pairItem('Mária Kováčová').querySelector('[role="alert"]')).toBeNull();
    // A merge of the second pair starts: its answer is held, and the notice of the earlier merge (none here) and the
    // pair's own message (none) are gone while it runs.
    await openMerge('Ján Varga');
    confirmInDialog();
    expect((await screen.findAllByText('Zlučuje sa…')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/bol zlúčený do záznamu/)).toBeNull();
    open();
    await waitFor(() => expect(server.mergeCalls).toHaveLength(2));
  });

  it('REG-004 AC2: a notice from an earlier merge is cleared when another merge starts', async () => {
    let open!: () => void;
    const hold = new Promise<void>((resolve) => {
      open = resolve;
    });
    fakeServer({
      pairs: [
        [player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)],
        [player(P3, 'Ján Varga', T3, 'M'), player(P4, 'Ján Varga', '2026-12-03T09:00:00.000Z', 'M')],
      ],
      answers: [undefined as unknown as MergeAnswer, { hold }],
    });
    renderSection();
    await openMerge('Mária Kováčová');
    confirmInDialog();
    expect(await screen.findByText(/bol zlúčený do záznamu/)).toBeInTheDocument();
    await openMerge('Ján Varga');
    confirmInDialog();
    await waitFor(() => expect(screen.queryByText(/bol zlúčený do záznamu/)).toBeNull());
    open();
  });

  it('REG-004 AC2: an action of the screen clears the notice of a merge (the action token changes)', async () => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', T1), player(P2, 'Mária Kováčová', T2)]] });
    const { rerender } = renderSection({ actionToken: 0 });
    await openMerge('Mária Kováčová');
    confirmInDialog();
    expect(await screen.findByText(/bol zlúčený do záznamu/)).toBeInTheDocument();
    rerender(1);
    await waitFor(() => expect(screen.queryByText(/bol zlúčený do záznamu/)).toBeNull());
  });

  it('REG-004 AC2: two different people with the same name, age and sex: the pair can be left alone, and nothing is merged', async () => {
    const server = fakeServer({ pairs: [[player(P1, 'Martin Čulák', T1, 'M'), player(P2, 'Martin Čulák', T2, 'M')]] });
    renderSection();
    await waitFor(() => pairItem('Martin Čulák'));
    expect(server.mergeCalls).toHaveLength(0);
    expect(pairItems()).toHaveLength(1);
  });
});
