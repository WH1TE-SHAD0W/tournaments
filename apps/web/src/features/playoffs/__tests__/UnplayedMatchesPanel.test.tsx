// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { BracketPreviewScreen } from '../BracketPreviewScreen';
import type { QualifiersView, UnplayedMatch } from '../playoffs-api';
import { previewFor, settledView } from './fixtures';

interface Call {
  method: string;
  url: string;
  body?: unknown;
  requestId: string | null;
}

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Synthetic names from docs/05-slovak.md; no real player data.
const match = (id: string, a: string, b: string, extra: Partial<UnplayedMatch> = {}): UnplayedMatch => ({
  id,
  version: 3,
  status: 'scheduled',
  round: 2,
  groupId: 'g-a',
  groupName: 'Skupina A',
  tableLabel: null,
  playerA: { id: `${id}-a`, name: a },
  playerB: { id: `${id}-b`, name: b },
  forceable: true,
  ...extra,
});

const provisional = (n: number): QualifiersView => ({ ...settledView(), status: 'provisional', complete: false, unfinishedMatches: n, qualifiersFinal: false, seedsFinal: false });

/**
 * A fake of the admin playoffs routes with a list of unplayed matches: a successful walkover or cancellation takes the
 * match out of the list; when none is left the group stage is complete and the preview opens.
 */
function fakeServer(options: { matches: UnplayedMatch[]; force?: (call: Call) => Response | undefined }) {
  const calls: Call[] = [];
  const state = { matches: [...options.matches] };
  const view = () => (state.matches.length > 0 ? provisional(state.matches.length) : settledView());
  const groupStage = () => ({
    divisionId: 'div-a',
    stage: 'group_stage',
    complete: state.matches.length === 0,
    totalMatches: 12,
    unfinishedMatches: state.matches.length,
    bracketOpen: state.matches.length === 0,
  });
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const call = { method, url, body, requestId: new Headers(init?.headers).get('X-Request-ID') };
    calls.push(call);
    if (method === 'GET' && url.endsWith('/api/admin/divisions')) return json(200, [{ id: 'div-a', name: 'Muži' }]);
    if (method === 'GET' && url.endsWith('/api/admin/playoffs/div-a/qualifiers')) return json(200, view());
    if (method === 'GET' && url.endsWith('/api/admin/playoffs/div-a/bracket-preview')) {
      const v = view();
      return json(200, v.status === 'provisional' ? { ...previewFor(v), blocker: 'group_stage_incomplete' } : previewFor(v));
    }
    if (method === 'GET' && url.endsWith('/api/admin/playoffs/div-a/unplayed-matches')) {
      return json(200, { divisionId: 'div-a', stage: 'group_stage', matches: state.matches });
    }
    const action = url.match(/\/api\/admin\/playoffs\/div-a\/unplayed-matches\/([^/]+)\/(walkover|cancel)$/);
    if (method === 'POST' && action) {
      const refused = options.force?.(call);
      if (refused) return refused;
      state.matches = state.matches.filter((m) => m.id !== action[1]);
      const result = action[2] === 'walkover' ? { walkover: { version: body.version + 1 } } : { cancel: { version: body.version + 1, status: 'cancelled' } };
      return json(200, { ...result, groupStage: groupStage() });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', mock);
  return { calls, state };
}

function renderScreen() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BracketPreviewScreen />
    </QueryClientProvider>,
  );
}

const panel = () => screen.findByRole('region', { name: 'Ukončenie skupinovej fázy' });
const rowOf = async (id: string) => {
  const p = await panel();
  await waitFor(() => expect(p.querySelector(`tr[data-match="${id}"]`)).not.toBeNull());
  return p.querySelector(`tr[data-match="${id}"]`) as HTMLElement;
};
const posts = (calls: Call[]) => calls.filter((c) => c.method === 'POST');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BRK-001 item 2: forcing the group stage complete in the bracket preview', () => {
  it('BRK-001 AC2: while the group stage is incomplete the preview says why and lists the unplayed matches', async () => {
    fakeServer({
      matches: [
        match('m-1', 'Jozef Horváth', 'Peter Novák', { tableLabel: '3', status: 'called' }),
        match('m-2', 'Mária Kováčová', 'Lucia Szabová', { groupId: 'g-b', groupName: 'Skupina B', round: 1 }),
        match('m-3', 'Martin Tóth', 'Ján Varga', { status: 'in_play', forceable: false, tableLabel: '1' }),
      ],
    });
    renderScreen();
    const p = await panel();
    expect(await within(p).findByText('NEDOHRATÉ ZÁPASY SKUPÍN · 3')).toBeInTheDocument();
    expect(within(p).getByText('Pavúk sa otvorí, až keď budú všetky zápasy skupín ukončené.')).toBeInTheDocument();
    const rows = within(within(p).getByRole('table')).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText('Jozef Horváth')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Peter Novák')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('VYVOLANÝ')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Stôl 3')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('2. kolo')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Skupina B')).toBeInTheDocument();
    // Each forceable match offers a walkover for either player and a cancellation.
    expect(within(rows[0]!).getByRole('button', { name: 'Kontumácia · vyhráva Jozef Horváth' })).toBeInTheDocument();
    expect(within(rows[0]!).getByRole('button', { name: 'Kontumácia · vyhráva Peter Novák' })).toBeInTheDocument();
    expect(within(rows[0]!).getByRole('button', { name: 'Zrušiť zápas' })).toBeInTheDocument();
    // A match in play is listed but cannot be forced: its referee or a takeover ends it.
    expect(within(rows[2]!).queryByRole('button')).toBeNull();
    expect(within(rows[2]!).getByText('Hrá sa: ukončí ho rozhodca alebo prevzatie.')).toBeInTheDocument();
    // The bracket cannot be confirmed meanwhile.
    expect(screen.getByRole('button', { name: 'Potvrdiť pavúk' })).toBeDisabled();
    expect(screen.getByText('Pavúk sa dá potvrdiť až po dohratí všetkých zápasov skupín.')).toBeInTheDocument();
  });

  it('BRK-001 AC2: a walkover for side A is confirmed in a dialog and sends the version and a request id', async () => {
    const { calls } = fakeServer({ matches: [match('m-1', 'Jozef Horváth', 'Peter Novák'), match('m-2', 'Mária Kováčová', 'Lucia Szabová')] });
    renderScreen();
    fireEvent.click(within(await rowOf('m-1')).getByRole('button', { name: 'Kontumácia · vyhráva Jozef Horváth' }));
    const dialog = screen.getByRole('dialog', { name: 'Zaznamenať kontumáciu?' });
    expect(within(dialog).getByText('Jozef Horváth vyhráva kontumáciou zápas proti hráčovi Peter Novák (Skupina A, 2. kolo).')).toBeInTheDocument();
    // Nothing is sent before the confirmation.
    expect(posts(calls)).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť kontumáciu' }));
    expect(await screen.findByText('Kontumácia je zaznamenaná. Nedohraté zápasy skupín: 1.')).toBeInTheDocument();
    const [post] = posts(calls);
    expect(post!.url).toMatch(/\/api\/admin\/playoffs\/div-a\/unplayed-matches\/m-1\/walkover$/);
    expect(post!.body).toEqual({ version: 3, winner: 'A' });
    expect(post!.requestId).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect((screen.getByRole('region', { name: 'Ukončenie skupinovej fázy' })).querySelector('tr[data-match="m-1"]')).toBeNull());
  });

  it('BRK-001 AC2: a walkover for side B sends winner B', async () => {
    const { calls } = fakeServer({ matches: [match('m-1', 'Jozef Horváth', 'Peter Novák'), match('m-2', 'Mária Kováčová', 'Lucia Szabová')] });
    renderScreen();
    fireEvent.click(within(await rowOf('m-1')).getByRole('button', { name: 'Kontumácia · vyhráva Peter Novák' }));
    const dialog = screen.getByRole('dialog', { name: 'Zaznamenať kontumáciu?' });
    expect(within(dialog).getByText('Peter Novák vyhráva kontumáciou zápas proti hráčovi Jozef Horváth (Skupina A, 2. kolo).')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Potvrdiť kontumáciu' }));
    await screen.findByText('Kontumácia je zaznamenaná. Nedohraté zápasy skupín: 1.');
    expect(posts(calls)[0]!.body).toEqual({ version: 3, winner: 'B' });
  });

  it('BRK-001 AC2: a cancellation is confirmed in a dialog and sends only the version', async () => {
    const { calls } = fakeServer({ matches: [match('m-1', 'Jozef Horváth', 'Peter Novák'), match('m-2', 'Mária Kováčová', 'Lucia Szabová')] });
    renderScreen();
    fireEvent.click(within(await rowOf('m-2')).getByRole('button', { name: 'Zrušiť zápas' }));
    const dialog = screen.getByRole('dialog', { name: 'Zrušiť zápas?' });
    expect(within(dialog).getByText('Zrušený zápas sa nezapočíta ani jednému hráčovi.')).toBeInTheDocument();
    // "Späť" closes it without sending anything.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Späť' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(posts(calls)).toHaveLength(0);
    fireEvent.click(within(await rowOf('m-2')).getByRole('button', { name: 'Zrušiť zápas' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Zrušiť zápas?' })).getByRole('button', { name: 'Zrušiť zápas' }));
    await screen.findByText('Zápas je zrušený. Nedohraté zápasy skupín: 1.');
    const [post] = posts(calls);
    expect(post!.url).toMatch(/\/unplayed-matches\/m-2\/cancel$/);
    expect(post!.body).toEqual({ version: 3 });
    expect(post!.requestId).toBeTruthy();
  });

  it('BRK-001 AC2: a stale version shows the Slovak text and reloads the list', async () => {
    const { calls } = fakeServer({
      matches: [match('m-1', 'Jozef Horváth', 'Peter Novák')],
      force: () => json(409, { code: 'STALE_VERSION', match: { id: 'm-1', version: 4 } }),
    });
    renderScreen();
    fireEvent.click(within(await rowOf('m-1')).getByRole('button', { name: 'Zrušiť zápas' }));
    const before = calls.filter((c) => c.url.endsWith('/unplayed-matches')).length;
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zrušiť zápas' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Zápas sa medzitým zmenil. Zoznam je obnovený, skontrolujte ho a skúste to znova.');
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/unplayed-matches')).length).toBeGreaterThan(before));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('BRK-001 AC2: an error is shown as Slovak text keyed by its code, never the server text', async () => {
    fakeServer({
      matches: [match('m-1', 'Jozef Horváth', 'Peter Novák')],
      force: (call) => (call.url.endsWith('/walkover') ? json(409, { code: 'INVALID_STATE' }) : json(503, { code: 'SERVER_BUSY' })),
    });
    renderScreen();
    fireEvent.click(within(await rowOf('m-1')).getByRole('button', { name: 'Kontumácia · vyhráva Jozef Horváth' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Potvrdiť kontumáciu' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Zápas sa už začal alebo skončil, alebo kategória už nie je v skupinovej fáze. Zoznam je obnovený.',
    );
    fireEvent.click(within(await rowOf('m-1')).getByRole('button', { name: 'Zrušiť zápas' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zrušiť zápas' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Server je práve vyťažený. Skúste to prosím znova.'));
  });

  it('BRK-001 AC1, AC2: when no unplayed match is left the preview opens', async () => {
    fakeServer({ matches: [match('m-1', 'Jozef Horváth', 'Peter Novák')] });
    renderScreen();
    fireEvent.click(within(await rowOf('m-1')).getByRole('button', { name: 'Kontumácia · vyhráva Peter Novák' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Potvrdiť kontumáciu' }));
    expect(await screen.findByText('Kontumácia je zaznamenaná. Všetky zápasy skupín sú ukončené. Náhľad pavúka je otvorený.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Ukončenie skupinovej fázy' })).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Potvrdiť pavúk' })).toBeEnabled());
  });

  it('BRK-001 AC2: a settled division shows no list of unplayed matches', async () => {
    const { calls } = fakeServer({ matches: [] });
    renderScreen();
    await screen.findByRole('list', { name: 'Postupujúci a hranica postupu' });
    expect(screen.queryByRole('region', { name: 'Ukončenie skupinovej fázy' })).toBeNull();
    expect(calls.some((c) => c.url.endsWith('/unplayed-matches'))).toBe(false);
  });
});
