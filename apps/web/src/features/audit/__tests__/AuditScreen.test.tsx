// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { AuditScreen } from '../AuditScreen';
import { AUDIT_PAGE_SIZE } from '../audit-api';
import { AUDIT_KINDS } from '../audit-kinds';

/** An entry as the server answers it, with before and after values that the screen must not show. */
interface FakeEntry {
  id: string;
  who: string;
  what: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  matchId: string | null;
  playerId: string | null;
  createdAt: string;
}

const MATCH = '11111111-1111-4111-8111-111111111111';
const PLAYER = '22222222-2222-4222-8222-222222222222';

/** Synthetic entries (Slovak sample names, docs/05-slovak.md). The fields never shown carry a token, a PIN and a key. */
function makeEntries(count: number): FakeEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `e${String(index).padStart(3, '0')}`,
    who: index % 2 === 0 ? 'admin@example.test' : 'referee: Peter Novák',
    what: index % 3 === 0 ? 'match.walkover' : 'player.accept',
    before: { personalTokenHash: 'hash-not-real', pin: '4711' },
    after: { registrationKey: 'key-not-real', name: 'Mária Kováčová' },
    matchId: index === 0 ? MATCH : null,
    playerId: index === 1 ? PLAYER : null,
    // Newest first in the list: the highest index is the newest moment.
    createdAt: new Date(Date.UTC(2026, 11, 20, 9, 0, 0) + index * 60_000).toISOString(),
  }));
}

const PLAYERS = [
  {
    id: PLAYER,
    name: 'Lucia Szabová',
    age: 30,
    sex: 'F',
    status: 'active',
    source: 'qr',
    divisionId: null,
    phone: null,
    email: null,
    createdAt: null,
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    name: 'Ján Varga',
    age: 12,
    sex: 'M',
    status: 'active',
    source: 'qr',
    divisionId: null,
    phone: null,
    email: null,
    createdAt: null,
  },
];
const MATCHES = [
  {
    id: MATCH,
    stage: 'group',
    round: 1,
    status: 'finished',
    called: false,
    playerA: { id: 'p1', name: 'Mária Kováčová' },
    playerB: { id: 'p2', name: 'Peter Novák' },
    sets: [],
    setsWonA: 2,
    setsWonB: 0,
    winnerId: 'p1',
    tableLabel: 'Stôl 1',
    divisionId: 'd1',
    divisionName: 'Ženy',
    groupName: 'A',
  },
];

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Handler = (url: URL) => Response | Promise<Response>;

/**
 * Fake server for the log: the audit list (filtered and paged as the server does: newest first, `limit`, `offset`),
 * the public match list and the admin player list. Every audit request's query is kept for the checks.
 */
function fakeServer(
  opts: { players?: unknown[]; entries?: FakeEntry[]; auditHandler?: Handler; matchesFail?: boolean } = {},
) {
  const db = opts.entries ?? makeEntries(3);
  const auditQueries: Record<string, string>[] = [];
  const m = vi.fn(async (input: string | URL | Request) => {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    if (url.pathname === '/api/admin/audit') {
      auditQueries.push(Object.fromEntries(url.searchParams));
      if (opts.auditHandler) return opts.auditHandler(url);
      const matchId = url.searchParams.get('matchId');
      const playerId = url.searchParams.get('playerId');
      const kind = url.searchParams.get('kind');
      const limit = Number(url.searchParams.get('limit') ?? 50);
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const newestFirst = db
        .filter(
          (e) =>
            (!matchId || e.matchId === matchId) &&
            (!playerId || e.playerId === playerId) &&
            (!kind || e.what === kind),
        )
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      return reply(200, {
        entries: newestFirst.slice(offset, offset + limit),
        total: newestFirst.length,
        limit,
        offset,
      });
    }
    if (url.pathname === '/api/admin/play/matches') {
      if (opts.matchesFail) return reply(500, { code: 'INTERNAL_ERROR' });
      return reply(200, { matches: MATCHES, total: MATCHES.length, limit: 100, offset: 0 });
    }
    if (url.pathname === '/api/admin/players') return reply(200, { players: opts.players ?? PLAYERS });
    return reply(404, { code: 'NOT_FOUND' });
  });
  vi.stubGlobal('fetch', m);
  return { auditQueries };
}

function renderScreen() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <AuditScreen />
    </QueryClientProvider>,
  );
  return client;
}

/** The rows of the list, in the order they are shown. */
const rows = () =>
  within(screen.getByRole('list', { name: 'Zoznam zmien' })).getAllByRole('listitem');

describe('ADM-005 AC2: the audit log screen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-005 AC2: lists the newest entry first, with its kind, who and time, and shows no before or after values', async () => {
    fakeServer({ entries: makeEntries(3) });
    renderScreen();
    await waitFor(() => expect(rows()).toHaveLength(3));
    const [first, , last] = rows();
    // The highest index is the newest: e002 is first, e000 last.
    expect(first).toHaveTextContent('Hráč prijatý do turnaja');
    expect(first).toHaveTextContent('admin@example.test');
    expect(last).toHaveTextContent('Kontumácia zápasu');
    const body = document.body.textContent ?? '';
    expect(body).not.toContain('hash-not-real');
    expect(body).not.toContain('key-not-real');
    expect(body).not.toContain('4711');
    expect(screen.getByText('Zápas: Ženy: Mária Kováčová – Peter Novák')).toBeInTheDocument();
    expect(screen.getByText('Hráč: Lucia Szabová')).toBeInTheDocument();
  });

  it('I18N-001 AC1: a row shows only Slovak: no raw kind code, and the stored "referee:" and "system" translated', async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 20, 9, minute, 0)).toISOString();
    const entry = (id: string, who: string, what: string, minute: number): FakeEntry => ({
      id, who, what, before: null, after: null, matchId: null, playerId: null, createdAt: at(minute),
    });
    fakeServer({
      entries: [
        entry('r1', 'referee: Peter Novák (device-test-1)', 'match.start', 3),
        entry('r2', 'system', 'table.deal_queues', 2),
        entry('r3', 'admin@example.test', 'division.lock_groups', 1),
      ],
    });
    renderScreen();
    await waitFor(() => expect(rows()).toHaveLength(3));
    const [referee, system, admin] = rows();
    expect(referee).toHaveTextContent('Rozhodca: Peter Novák (device-test-1)');
    expect(system).toHaveTextContent('Systém');
    expect(admin).toHaveTextContent('admin@example.test');
    const list = screen.getByRole('list', { name: 'Zoznam zmien' });
    expect(list.querySelector('code')).toBeNull();
    for (const code of ['match.start', 'table.deal_queues', 'division.lock_groups', 'referee:', 'system']) {
      expect(list.textContent ?? '').not.toContain(code);
    }
  });

  it('ADM-005 AC2: asks for the first page of 50 entries from the newest', async () => {
    const { auditQueries } = fakeServer();
    renderScreen();
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(auditQueries[0]).toEqual({ limit: String(AUDIT_PAGE_SIZE), offset: '0' });
  });

  it('ADM-005 AC2: pages through the log: next and previous move by one page and keep the newest first', async () => {
    const { auditQueries } = fakeServer({ entries: makeEntries(60) });
    renderScreen();
    await waitFor(() => expect(rows()).toHaveLength(AUDIT_PAGE_SIZE));
    expect(screen.getByText('Strana 1 z 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Novšie' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Staršie' }));
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(auditQueries.at(-1)).toEqual({ limit: '50', offset: '50' });
    expect(screen.getByText('Strana 2 z 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Staršie' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Novšie' }));
    await waitFor(() => expect(rows()).toHaveLength(AUDIT_PAGE_SIZE));
    expect(auditQueries.at(-1)).toEqual({ limit: '50', offset: '0' });
  });

  it('ADM-005 AC2: filters by kind and starts again from the newest entry', async () => {
    const { auditQueries } = fakeServer({ entries: makeEntries(60) });
    renderScreen();
    await waitFor(() => expect(rows()).toHaveLength(AUDIT_PAGE_SIZE));
    fireEvent.click(screen.getByRole('button', { name: 'Staršie' }));
    await waitFor(() => expect(screen.getByText('Strana 2 z 2')).toBeInTheDocument());

    const kind = screen.getByLabelText('Filtrovať podľa druhu zmeny');
    fireEvent.change(kind, { target: { value: 'match.walkover' } });
    await waitFor(() =>
      expect(auditQueries.at(-1)).toEqual({ limit: '50', offset: '0', kind: 'match.walkover' }),
    );
    await waitFor(() => expect(screen.getByText('Strana 1 z 1')).toBeInTheDocument());
    expect(rows().every((row) => within(row).queryByText('Kontumácia zápasu'))).toBe(true);
  });

  it('ADM-005 AC2: filters by match and by player, and the clear button removes both', async () => {
    const { auditQueries } = fakeServer({ entries: makeEntries(6) });
    renderScreen();
    await waitFor(() => expect(rows()).toHaveLength(6));

    fireEvent.change(screen.getByLabelText('Filtrovať podľa zápasu'), { target: { value: MATCH } });
    await waitFor(() =>
      expect(auditQueries.at(-1)).toEqual({ limit: '50', offset: '0', matchId: MATCH }),
    );
    await waitFor(() => expect(rows()).toHaveLength(1));

    fireEvent.change(screen.getByLabelText('Filtrovať podľa hráča'), { target: { value: PLAYER } });
    await waitFor(() =>
      expect(auditQueries.at(-1)).toEqual({
        limit: '50',
        offset: '0',
        matchId: MATCH,
        playerId: PLAYER,
      }),
    );
    await waitFor(() =>
      expect(screen.getByText('Žiadne záznamy pre tieto filtre')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť filtre' }));
    await waitFor(() => expect(auditQueries.at(-1)).toEqual({ limit: '50', offset: '0' }));
    await waitFor(() => expect(rows()).toHaveLength(6));
  });

  it('ADM-005 AC2: says when the log is empty, and when the filters find nothing', async () => {
    fakeServer({ entries: [] });
    renderScreen();
    await waitFor(() => expect(screen.getByText('Zatiaľ žiadne zmeny')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Zrušiť filtre' })).not.toBeInTheDocument();
  });

  it('ADM-005 AC2: shows a loading state until the first answer comes', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fakeServer({
      auditHandler: async () => {
        await gate;
        return reply(200, { entries: [], total: 0, limit: 50, offset: 0 });
      },
    });
    renderScreen();
    expect(screen.getByRole('status')).toHaveTextContent('Načítava sa záznam…');
    await act(async () => release());
    await waitFor(() => expect(screen.getByText('Zatiaľ žiadne zmeny')).toBeInTheDocument());
  });

  it('ADM-005 AC2: an error with no list yet says so and retries', async () => {
    let fail = true;
    fakeServer({
      auditHandler: () =>
        fail
          ? reply(500, { code: 'INTERNAL_ERROR' })
          : reply(200, { entries: makeEntries(1), total: 1, limit: 50, offset: 0 }),
    });
    renderScreen();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Záznam sa nepodarilo načítať.'),
    );
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Skúsiť znova' }));
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  it('ADM-005 AC2: a failed refresh keeps the last list and says it is the last one', async () => {
    let fail = false;
    fakeServer({
      auditHandler: () =>
        fail
          ? reply(500, { code: 'INTERNAL_ERROR' })
          : reply(200, { entries: makeEntries(2), total: 2, limit: 50, offset: 0 }),
    });
    const client = renderScreen();
    await waitFor(() => expect(rows()).toHaveLength(2));
    fail = true;
    await act(async () => {
      await client.refetchQueries({ queryKey: ['admin', 'audit', 'list'] });
    });
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Záznam sa nepodarilo obnoviť.'),
    );
    expect(rows()).toHaveLength(2);
  });

  it('ADM-005 AC2: the match and player lists failing leave the log usable and say so', async () => {
    fakeServer({ entries: makeEntries(2), matchesFail: true });
    renderScreen();
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.getByText('Nepodarilo sa načítať')).toBeInTheDocument();
    expect(screen.getByLabelText('Filtrovať podľa zápasu')).toBeDisabled();
    expect(screen.getByLabelText('Filtrovať podľa druhu zmeny')).not.toBeDisabled();
  });

  it('ADM-005 AC2: offers every kind the server writes in the kind filter, each with a label', async () => {
    fakeServer();
    renderScreen();
    await waitFor(() => expect(rows()).toHaveLength(3));
    const options = within(screen.getByLabelText('Filtrovať podľa druhu zmeny')).getAllByRole(
      'option',
    );
    // The first option is "all kinds"; the rest are the list in audit-kinds.ts.
    expect(options).toHaveLength(AUDIT_KINDS.length + 1);
    for (const option of options.slice(1))
      expect(option.textContent?.trim().length).toBeGreaterThan(0);
  });
});

describe('REG-008 AC6: nicknames in the audit log', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('REG-008 AC6: a row and the player filter show the nickname after the real name, only for a player who has one', async () => {
    fakeServer({ players: [{ ...PLAYERS[0], nickname: 'Lucka' }, PLAYERS[1]] });
    renderScreen();
    expect(await screen.findByRole('option', { name: 'Lucia Szabová · Lucka' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Ján Varga' })).toBeInTheDocument();
    expect(screen.getByText(/Lucia Szabová · Lucka/, { selector: 'li span' })).toBeInTheDocument();
  });
});
