// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { DuplicatePairs } from '../DuplicatePairs';
import { duplicatesKey } from '../duplicates-api';

// Synthetic players (Slovak sample names, docs/05-slovak.md). The fake server answers the duplicates and merge routes the
// way the real server does, including the replay of a stored answer for the same request id; the typed client and the
// merge client run unchanged.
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

const player = (id: string, name: string, age: number | null, createdAt: string): FakePlayer => ({
  id,
  name,
  age,
  sex: 'F',
  status: 'active',
  source: 'qr',
  divisionId: 'd1',
  createdAt,
});

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const P3 = '33333333-3333-4333-8333-333333333333';
const P4 = '44444444-4444-4444-8444-444444444444';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** One answer of the merge route: a status and body, `'lost'` (no answer), or `'saved-lost'` (saved, the answer is lost). */
type MergeAnswer = { status: number; body: unknown } | 'lost' | 'saved-lost';

/**
 * A fake server with one shared copy of the duplicates. Answers come from `answers` in order; when that list is empty a
 * merge succeeds (and a missing record is 404). Every answer is stored under its request id, and a request with a stored id
 * gets the stored answer again, as the real server does.
 */
function fakeServer(initial: { pairs: FakePlayer[][]; answers?: MergeAnswer[] }) {
  let players: FakePlayer[] = initial.pairs.flat();
  const answers = [...(initial.answers ?? [])];
  const stored = new Map<string, { status: number; body: unknown }>();
  const mergeCalls: Array<{ keepId: string; removeId: string; requestId: string | null }> = [];
  const pairsOf = (list: FakePlayer[]) => {
    const out: { a: FakePlayer; b: FakePlayer }[] = [];
    // The same rule as the server: the name ignoring case and diacritics, and the same age.
    const key = (p: FakePlayer) => `${p.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()}|${p.age}`;
    for (const a of list) for (const b of list) if (key(a) === key(b) && a.createdAt < b.createdAt) out.push({ a, b });
    return out;
  };
  const state = { pairsFailing: false };
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/public/tournament') {
      return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: [{ id: 'd1', name: 'Muži 18–35', stage: 'groups' }] });
    }
    if (url.pathname === '/api/admin/players/duplicates' && method === 'GET') {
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
      if (next && next !== 'saved-lost') {
        result = next;
      } else if (!players.some((p) => p.id === body.keepId) || !players.some((p) => p.id === body.removeId)) {
        result = { status: 404, body: { code: 'NOT_FOUND' } };
      } else {
        players = players.filter((p) => p.id !== body.removeId);
        result = { status: 200, body: { keptId: body.keepId, movedMatches: 0, movedMembership: false } };
      }
      if (requestId) stored.set(requestId, result);
      if (next === 'saved-lost') throw new TypeError('network');
      return reply(result.status, result.body);
    }
    return reply(404, { code: 'NOT_FOUND' });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, mergeCalls, state };
}

function renderSection(onMerged = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DuplicatePairs disabled={false} onMerged={onMerged} />
    </QueryClientProvider>,
  );
  return { client, onMerged };
}

const pairItems = () => Array.from(document.querySelectorAll<HTMLElement>('li.admin-duplicate-pair'));
const pairItem = (name: string, index = 0) => {
  const found = pairItems().filter((li) => li.textContent?.includes(name));
  if (!found[index]) throw new Error(`no pair ${name} #${index}`);
  return found[index];
};

/** Picks the record at `index` in the first pair with this name, then opens the merge confirmation. */
async function pickAndConfirm(name: string, keepIndex: number) {
  const item = await waitFor(() => pairItem(name));
  fireEvent.click(within(item).getAllByRole('radio')[keepIndex]);
  fireEvent.click(within(item).getByRole('button', { name: /Zlúčiť záznamy hráča/ }));
  return screen.findByRole('dialog');
}

const confirmInDialog = () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zlúčiť záznamy' }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('REG-004 AC2: the possible duplicates are shown with what helps the admin decide', () => {
  it('REG-004 AC2: the count is in full Slovak plural forms, and both records show name, age, status, source and division', async () => {
    fakeServer({
      pairs: [
        [player(P1, 'Mária Kováčová', 34, '2026-12-01T08:00:00.000Z'), player(P2, 'Maria Kovacova', 34, '2026-12-05T08:00:00.000Z')],
        [player(P3, 'Ján Varga', 12, '2026-12-02T09:00:00.000Z'), player(P4, 'Ján Varga', 12, '2026-12-03T09:00:00.000Z')],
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
    expect(within(item).getAllByText('Muži 18–35')).toHaveLength(2);
    expect(within(item).getAllByRole('radio')).toHaveLength(2);
  });

  it('REG-004 AC2: with no possible duplicate the section is one quiet line and no list', async () => {
    fakeServer({ pairs: [] });
    renderSection();
    expect(await screen.findByText('Žiadne možné duplicity.')).toBeInTheDocument();
    expect(pairItems()).toHaveLength(0);
  });

  it('REG-004 AC2: the merge button stays off, with its reason, until one record is picked (no preselection)', async () => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', 34, '2026-12-01T08:00:00.000Z'), player(P2, 'Mária Kováčová', 34, '2026-12-05T08:00:00.000Z')]] });
    renderSection();
    const item = await waitFor(() => pairItem('Mária Kováčová'));
    const button = within(item).getByRole('button', { name: /Zlúčiť záznamy hráča/ });
    expect(button).toBeDisabled();
    expect(within(item).getByText('Najprv vyberte, ktorý záznam zostane.')).toBeInTheDocument();
    expect(within(item).getAllByRole('radio').every((radio) => !(radio as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(within(item).getAllByRole('radio')[1]);
    expect(button).toBeEnabled();
    expect(within(item).queryByText('Najprv vyberte, ktorý záznam zostane.')).toBeNull();
  });
});

describe('REG-004 AC2: the merge is confirmed in a dialog that says what happens, then the lists are read again', () => {
  it('REG-004 AC2: the confirmation says whose data stays, that the other record is deleted for good, that its link stops, and that its place and matches move', async () => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', 34, '2026-12-01T08:00:00.000Z'), player(P2, 'Mária Kováčová', 34, '2026-12-05T08:00:00.000Z')]] });
    renderSection();
    const dialog = await pickAndConfirm('Mária Kováčová', 0);
    expect(dialog).toHaveAccessibleName('Zlúčiť hráča Mária Kováčová do hráča Mária Kováčová?');
    expect(dialog).toHaveTextContent('Zostanú údaje hráča Mária Kováčová: meno, vek, pohlavie, kontakt a osobný odkaz.');
    expect(dialog).toHaveTextContent('Záznam hráča Mária Kováčová sa zmaže a nedá sa obnoviť.');
    expect(dialog).toHaveTextContent('Osobný odkaz hráča Mária Kováčová prestane fungovať hneď.');
    expect(dialog).toHaveTextContent('Jeho miesto v skupine a jeho zápasy sa presunú na hráča Mária Kováčová.');
    // Cancel is the safe default: the focus starts on it, and nothing is sent.
    expect(within(dialog).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('REG-004 AC2: a merged answer sends the chosen record as the kept one, names both players, drops the pair and tells the screen which record is gone', async () => {
    const server = fakeServer({ pairs: [[player(P1, 'Mária Kováčová', 34, '2026-12-01T08:00:00.000Z'), player(P2, 'Mária Kováčová', 34, '2026-12-05T08:00:00.000Z')]] });
    const { onMerged } = renderSection();
    await pickAndConfirm('Mária Kováčová', 1);
    confirmInDialog();
    expect(await screen.findByText(/Hráč Mária Kováčová bol zlúčený do hráča Mária Kováčová\./)).toBeInTheDocument();
    expect(server.mergeCalls).toHaveLength(1);
    expect(server.mergeCalls[0]).toMatchObject({ keepId: P2, removeId: P1 });
    expect(onMerged).toHaveBeenCalledWith(P1);
    await waitFor(() => expect(pairItems()).toHaveLength(0));
    expect(screen.getByRole('status')).toHaveFocus();
  });

  it('REG-004 AC2: three equal records give three pairs; after one merge the remaining pair is the server\'s new answer', async () => {
    const server = fakeServer({
      pairs: [[player(P1, 'Ján Varga', 12, '2026-12-01T08:00:00.000Z'), player(P2, 'Ján Varga', 12, '2026-12-02T08:00:00.000Z'), player(P3, 'Ján Varga', 12, '2026-12-03T08:00:00.000Z')]],
    });
    renderSection();
    expect(await screen.findByRole('heading', { name: 'Možné duplicity: 3 dvojice' })).toBeInTheDocument();
    expect(pairItems()).toHaveLength(3);
    // The first pair: the first record stays and the second goes.
    await pickAndConfirm('Ján Varga', 0);
    confirmInDialog();
    expect(await screen.findByRole('heading', { name: 'Možná duplicita: 1 dvojica' })).toBeInTheDocument();
    expect(pairItems()).toHaveLength(1);
    expect(server.mergeCalls[0]).toMatchObject({ keepId: P1, removeId: P2 });
  });
});

describe('REG-004 AC2: every refusal and failure has its own text, and the pair keeps its state', () => {
  const refusal = (reason: string, matchIds: string[] = []): MergeAnswer => ({ status: 409, body: { code: 'CONFLICT', reason, matchIds } });
  const cases: [string, MergeAnswer[], RegExp][] = [
    ['PLAYER_IN_PLAY', [{ status: 409, body: { code: 'MATCH_ALREADY_LIVE', reason: 'PLAYER_IN_PLAY', matchIds: ['m1'] } }], /je v zápase.*Zápas v ceste: 1\./],
    ['BOTH_IN_GROUPS', [refusal('BOTH_IN_GROUPS')], /sú v skupinách/],
    ['GROUP_LOCKED', [refusal('GROUP_LOCKED')], /zamknutej skupine/],
    ['DIVISIONS_DIFFER', [refusal('DIVISIONS_DIFFER')], /rôznych kategóriách/],
    ['FINAL_PLACING_SET', [refusal('FINAL_PLACING_SET')], /konečné umiestnenie/],
    ['KEPT_PLAYER_NOT_ACTIVE', [refusal('KEPT_PLAYER_NOT_ACTIVE')], /nie je aktívny/],
    ['MATCH_CONFLICT', [refusal('MATCH_CONFLICT', ['m2', 'm3'])], /sám so sebou/],
    ['NOT_A_DUPLICATE', [refusal('NOT_A_DUPLICATE')], /nemajú zhodné meno a vek/],
    ['404 (already gone)', [{ status: 404, body: { code: 'NOT_FOUND' } }], /pravdepodobne zlúčenie už prebehlo/],
    ['500', [{ status: 500, body: { code: 'INTERNAL_ERROR' } }], /Zlúčenie sa nepodarilo\./],
    ['no answer on every try', ['lost', 'lost', 'lost'], /nie je isté, či sa zlúčenie uložilo/],
  ];

  it.each(cases)('REG-004 AC2: the answer %s shows its own text on that pair and the dialog closes', async (_name, answers, text) => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', 34, '2026-12-01T08:00:00.000Z'), player(P2, 'Mária Kováčová', 34, '2026-12-05T08:00:00.000Z')]], answers });
    renderSection();
    await pickAndConfirm('Mária Kováčová', 0);
    confirmInDialog();
    const alert = await waitFor(() => within(pairItem('Mária Kováčová')).getByRole('alert'));
    expect(alert).toHaveTextContent(text);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('REG-004 AC2: a lost answer is sent again with the same request id, and the merge that was done is reported as done', async () => {
    const server = fakeServer({ pairs: [[player(P1, 'Mária Kováčová', 34, '2026-12-01T08:00:00.000Z'), player(P2, 'Mária Kováčová', 34, '2026-12-05T08:00:00.000Z')]], answers: ['lost'] });
    renderSection();
    await pickAndConfirm('Mária Kováčová', 0);
    confirmInDialog();
    expect(await screen.findByText(/bol zlúčený do hráča/)).toBeInTheDocument();
    expect(server.mergeCalls).toHaveLength(2);
    expect(server.mergeCalls[0].requestId).toBeTruthy();
    expect(server.mergeCalls[1].requestId).toBe(server.mergeCalls[0].requestId);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('REG-004 AC2: a merge saved before its answer was lost ends in the true state: the pair is gone and no refusal is shown', async () => {
    const server = fakeServer({ pairs: [[player(P1, 'Mária Kováčová', 34, '2026-12-01T08:00:00.000Z'), player(P2, 'Mária Kováčová', 34, '2026-12-05T08:00:00.000Z')]], answers: ['saved-lost'] });
    renderSection();
    await pickAndConfirm('Mária Kováčová', 0);
    confirmInDialog();
    expect(await screen.findByText(/bol zlúčený do hráča/)).toBeInTheDocument();
    expect(server.mergeCalls[1].requestId).toBe(server.mergeCalls[0].requestId);
    expect(screen.queryByRole('alert')).toBeNull();
    await waitFor(() => expect(pairItems()).toHaveLength(0));
  });

  it('REG-004 AC2: an unknown answer sent again with the same choice keeps its id; a changed choice gets a new one', async () => {
    const server = fakeServer({
      pairs: [[player(P1, 'Mária Kováčová', 34, '2026-12-01T08:00:00.000Z'), player(P2, 'Mária Kováčová', 34, '2026-12-05T08:00:00.000Z')]],
      answers: ['lost', 'lost', 'lost', 'lost', 'lost', 'lost'],
    });
    renderSection();
    await pickAndConfirm('Mária Kováčová', 0);
    confirmInDialog();
    await waitFor(() => expect(within(pairItem('Mária Kováčová')).getByRole('alert')).toHaveTextContent('nie je isté'));
    const first = server.mergeCalls[0].requestId;
    // The same choice, sent again by the admin: the same id.
    await pickAndConfirm('Mária Kováčová', 0);
    confirmInDialog();
    await waitFor(() => expect(server.mergeCalls.length).toBeGreaterThanOrEqual(6));
    expect(server.mergeCalls.slice(3).every((call) => call.requestId === first)).toBe(true);
    // The other record kept: a changed choice, so a new id.
    await waitFor(() => expect(within(pairItem('Mária Kováčová')).getByRole('alert')).toBeInTheDocument());
    fireEvent.click(within(pairItem('Mária Kováčová')).getAllByRole('radio')[1]);
    await pickAndConfirm('Mária Kováčová', 1);
    confirmInDialog();
    await waitFor(() => expect(server.mergeCalls.length).toBeGreaterThanOrEqual(7));
    expect(server.mergeCalls[6].requestId).not.toBe(first);
  });

  it('REG-004 AC2: two pairs keep their own choice and their own message', async () => {
    fakeServer({
      pairs: [
        [player(P1, 'Mária Kováčová', 34, '2026-12-01T08:00:00.000Z'), player(P2, 'Mária Kováčová', 34, '2026-12-05T08:00:00.000Z')],
        [player(P3, 'Ján Varga', 12, '2026-12-02T09:00:00.000Z'), player(P4, 'Ján Varga', 12, '2026-12-03T09:00:00.000Z')],
      ],
      answers: [refusal('NOT_A_DUPLICATE')],
    });
    renderSection();
    await pickAndConfirm('Mária Kováčová', 0);
    // The second pair: a different choice; then the first pair is refused, and the second keeps its choice and no message.
    const second = await waitFor(() => pairItem('Ján Varga'));
    fireEvent.click(within(second).getAllByRole('radio')[1]);
    confirmInDialog();
    await waitFor(() => expect(within(pairItem('Mária Kováčová')).getByRole('alert')).toHaveTextContent('nemajú zhodné meno a vek'));
    expect(within(pairItem('Ján Varga')).queryByRole('alert')).toBeNull();
    expect(within(pairItem('Ján Varga')).getAllByRole('radio')[1]).toBeChecked();
    expect(within(pairItem('Mária Kováčová')).getAllByRole('radio')[0]).toBeChecked();
  });

  it('REG-004 AC2: a choice survives a background refetch of the pairs', async () => {
    fakeServer({ pairs: [[player(P1, 'Mária Kováčová', 34, '2026-12-01T08:00:00.000Z'), player(P2, 'Mária Kováčová', 34, '2026-12-05T08:00:00.000Z')]] });
    const { client } = renderSection();
    const item = await waitFor(() => pairItem('Mária Kováčová'));
    fireEvent.click(within(item).getAllByRole('radio')[0]);
    await act(async () => {
      await client.invalidateQueries({ queryKey: duplicatesKey() });
    });
    expect(within(pairItem('Mária Kováčová')).getAllByRole('radio')[0]).toBeChecked();
    expect(within(pairItem('Mária Kováčová')).getByRole('button', { name: /Zlúčiť záznamy hráča/ })).toBeEnabled();
  });

  it('REG-004 AC2: when the pairs cannot be read, the screen says so and offers a retry', async () => {
    const server = fakeServer({ pairs: [] });
    server.state.pairsFailing = true;
    renderSection();
    expect(await screen.findByRole('alert')).toHaveTextContent('Možné duplicity sa nepodarilo načítať.');
    expect(screen.getByRole('button', { name: 'Skúsiť znova' })).toBeInTheDocument();
  });
});
